/**
 * The session store: ordering, idempotency and isolation (Problem Statement §6).
 *
 * Responsibilities
 * ----------------
 * - hold each night's state apart from every other night (§6, "nights are
 *   fully isolated");
 * - put a night back in order when events arrive out of order, and give up
 *   on a lost event after config.gap_timeout_ms instead of waiting forever;
 * - answer a duplicate with exactly the response given the first time, even
 *   if the rules have changed since;
 * - detect a seq that arrives twice with a different payload.
 *
 * How ordering works
 * ------------------
 * The night has a cursor, `nextSeq`: the seq it is currently expecting.
 *
 *   - An event whose seq equals the cursor is processed immediately.
 *   - An event whose seq is ahead of the cursor is *parked* and waits for
 *     its turn. Parking is not a promise to handle it: the parked event is
 *     handled by whichever request claims it once the cursor reaches it.
 *   - When the cursor is waiting for a seq that never arrives, the wait ends
 *     after config.gap_timeout_ms and the cursor skips the lost seq.
 *
 * Every request that is waiting for a gap waits for the *cursor to advance*,
 * not for a particular seq. When the cursor advances, the parked event that
 * now has the turn is claimed by exactly one waiter.
 *
 * Concurrency
 * -----------
 * Each session owns a lock that serialises the short "apply this event" step.
 * The lock is never held while waiting for a missing event, so two requests
 * for the same session can never deadlock each other while one of them waits
 * out the gap timeout. Nights are independent, so one night never blocks
 * another.
 */

import { CompilationError } from '../compiler/compiler.js';
import { log } from '../config/logger.js';
import { isMoneyEvent } from '../domain/classification.js';
import type { ApiError, DecisionResponse, Event } from '../domain/types.js';
import { createSession, type Session } from './session.js';

/** A result that carries either a response or a graded error. */
export type ProcessOutcome =
  { ok: true; response: DecisionResponse } | { ok: false; error: ApiError; status: number };

interface Waiter {
  /** Called when the cursor advances past the waiter's seq. */
  resolve: (event: Event | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Per-session runtime state.
 *
 * The ordering state lives here rather than on the session so that the
 * session's own data is exactly the ledger the pipeline reads.
 */
interface SessionRuntime {
  session: Session;
  /** Events received out of order, keyed by seq, waiting for their turn. */
  pending: Map<number, Event>;
  /** The original event of each answered seq, for PAYLOAD_MISMATCH checks. */
  processed: Map<number, Event>;
  /** Resolvers waiting for the cursor to reach a seq. */
  waiters: Map<number, Set<Waiter>>;
  /** The lock that serialises the "apply the event" step. */
  chain: Promise<unknown>;
  /** The seq whose absence the cursor is currently waiting out. */
  gapSeq: number | null;
}

/** Called with the session lock held, for one event in its place in order. */
export type EventHandler = (
  session: Session,
  event: Event,
) => Promise<DecisionResponse> | DecisionResponse;

export class SessionStore {
  private readonly runtimes = new Map<string, SessionRuntime>();

  /** Does a night with this id exist? */
  has(sessionId: string): boolean {
    return this.runtimes.has(sessionId);
  }

  /** The live session, or undefined. */
  get(sessionId: string): Session | undefined {
    return this.runtimes.get(sessionId)?.session;
  }

  /**
   * Serialise work on one session.
   *
   * The chain is per session, so one night's slow event never blocks another
   * night. Callers must not call this while already holding the chain.
   */
  private withLock<T>(sessionId: string, fn: () => Promise<T> | T): Promise<T> {
    const runtime = this.runtimes.get(sessionId);
    if (!runtime) {
      return Promise.reject(new Error(`unknown session ${sessionId}`));
    }

    const result = runtime.chain.then(async () => {
      try {
        return await fn();
      } finally {
        runtime.chain = Promise.resolve();
      }
    });

    // Keep the chain alive even when a task throws.
    runtime.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Wait for the cursor to reach `seq`, or until the gap is given up.
   *
   * Resolves with the event that now holds the turn, or null when the seq
   * was skipped. The event is claimed by exactly one waiter.
   *
   * This never holds the session lock: the waiting happens outside
   * `withLock`, so an out-of-order pair cannot deadlock.
   */
  private waitForTurn(
    runtime: SessionRuntime,
    seq: number,
    timeoutMs: number,
  ): Promise<Event | null> {
    return new Promise<Event | null>((resolve) => {
      let settled = false;

      const settle = (value: Event | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(waiter.timer);
        const set = runtime.waiters.get(seq);
        set?.delete(waiter);
        if (set && set.size === 0) {
          runtime.waiters.delete(seq);
        }
        resolve(value);
      };

      const waiter: Waiter = {
        resolve: (event: Event | null) => settle(event),
        timer: setTimeout(() => settle(null), timeoutMs),
      };

      const set = runtime.waiters.get(seq) ?? new Set<Waiter>();
      set.add(waiter);
      runtime.waiters.set(seq, set);
    });
  }

  /**
   * Move the cursor on, releasing whoever now holds the turn.
   *
   * Called when an event takes its turn, and when a gap is given up.
   */
  private advance(runtime: SessionRuntime, toSeq: number): void {
    const session = runtime.session;
    session.nextSeq = toSeq;

    // The event that now holds the turn is claimed by one waiter.
    const claimed = runtime.pending.get(toSeq);
    if (claimed !== undefined) {
      runtime.pending.delete(toSeq);
      const set = runtime.waiters.get(toSeq);
      if (set) {
        runtime.waiters.delete(toSeq);
        const waiter = set.values().next().value as Waiter | undefined;
        waiter?.resolve(claimed);
      }
    }
  }

  /**
   * Put an arriving event in its place in the order of the night.
   *
   * Returns the event to process, or null when the night moved past this seq
   * without it.
   */
  private async order(
    runtime: SessionRuntime,
    event: Event,
  ): Promise<{ event: Event | null; stale: boolean; mismatch: boolean }> {
    const session = runtime.session;

    while (true) {
      if (event.seq < session.nextSeq) {
        // The night already moved past this seq.
        return { event: null, stale: true, mismatch: false };
      }

      if (event.seq === session.nextSeq) {
        return { event, stale: false, mismatch: false };
      }

      // A gap: park this event and wait for the cursor to reach its seq.
      const parked = runtime.pending.get(event.seq);
      if (parked && !samePayload(parked, event)) {
        return { event: null, stale: false, mismatch: true };
      }
      runtime.pending.set(event.seq, event);

      // Arm the gap timer for the seq the cursor is waiting on. When it
      // expires, the cursor skips that seq and moves on.
      const gapSeq = session.nextSeq;
      const armGap = this.armGapTimer(runtime, gapSeq);

      const timeoutMs = session.config.gap_timeout_ms;
      const claimed = await this.waitForTurn(runtime, event.seq, timeoutMs);
      armGap.cancel();

      if (claimed !== null) {
        return { event: claimed, stale: false, mismatch: false };
      }

      // The turn was not granted: either the gap was given up, or another
      // request took the event. Re-check the cursor.
      if (event.seq < session.nextSeq) {
        return { event: null, stale: true, mismatch: false };
      }
      if (event.seq === session.nextSeq) {
        // The cursor reached our seq but another request claimed the parked
        // event; that request is processing it, so ours is a duplicate.
        return { event: null, stale: false, mismatch: false };
      }
    }
  }

  /**
   * Arm the timer that gives up on a missing seq.
   *
   * When it fires, the cursor skips the lost seq and moves to the next seq
   * that has an event waiting, so a parked event takes the freed turn.
   */
  private armGapTimer(runtime: SessionRuntime, seq: number): { cancel: () => void } {
    const timeoutMs = runtime.session.config.gap_timeout_ms;

    // Only one timer per seq: the first request to notice the gap arms it.
    if (runtime.gapSeq === seq) {
      return { cancel: () => undefined };
    }
    runtime.gapSeq = seq;

    const timer = setTimeout(() => {
      runtime.gapSeq = null;
      void this.withLock(runtime.session.session_id, () => {
        const session = runtime.session;
        if (session.nextSeq !== seq) {
          // The cursor already moved on.
          return;
        }
        const parkedSeqs = [...runtime.pending.keys()]
          .filter((candidate) => candidate > seq)
          .sort((a, b) => a - b);
        const nextAvailable = parkedSeqs[0];
        this.advance(runtime, nextAvailable !== undefined ? nextAvailable : seq + 1);
      });
    }, timeoutMs);

    // The timer must not keep the process alive on its own.
    timer.unref?.();

    return {
      cancel: () => {
        clearTimeout(timer);
        if (runtime.gapSeq === seq) {
          runtime.gapSeq = null;
        }
      },
    };
  }

  /**
   * Apply one event to the session: take its turn and record it.
   *
   * The caller performs the money effects and stores the response; this only
   * advances the night and appends to the history.
   */
  private apply(runtime: SessionRuntime, event: Event): void {
    const session = runtime.session;
    session.history.push({
      event,
      seq: event.seq,
      tsMs: Date.parse(event.ts),
      account_id: event.account_id,
      customer_id: event.customer?.id,
    });
  }

  /**
   * Hand an arriving event to the night and get back what to answer.
   *
   * The event is put in its place in the night first, and only then is it
   * handled. A duplicate repeats the stored answer exactly.
   */
  async process(event: Event, handle: EventHandler): Promise<ProcessOutcome> {
    let runtime = this.runtimes.get(event.session_id);

    if (!runtime) {
      if (event.type !== 'SESSION_START') {
        // The session_id has had no SESSION_START.
        return { ok: false, status: 400, error: { error: 'UNKNOWN_SESSION' } };
      }
      runtime = {
        session: createSession(event),
        pending: new Map(),
        processed: new Map(),
        waiters: new Map(),
        chain: Promise.resolve(),
        gapSeq: null,
      };
      this.runtimes.set(event.session_id, runtime);
      log.info('session started', {
        session_id: event.session_id,
        accounts: runtime.session.accounts.size,
      });
    }

    // Check UNKNOWN_ACCOUNT before ordering so invalid 400s never take a seq turn.
    if (isMoneyEvent(event.type)) {
      if (!event.account_id || !runtime.session.accounts.has(event.account_id)) {
        return { ok: false, status: 400, error: { error: 'UNKNOWN_ACCOUNT' } };
      }
      if (
        event.type === 'TRANSFER' &&
        event.rail === 'INTERNAL' &&
        event.counterparty?.account_id &&
        !runtime.session.accounts.has(event.counterparty.account_id)
      ) {
        return { ok: false, status: 400, error: { error: 'UNKNOWN_ACCOUNT' } };
      }
    }

    // A duplicate of a seq we already answered: repeat that answer exactly.
    // A different payload for the same seq is a PAYLOAD_MISMATCH, so the two
    // checks must be made together, before either one wins.
    const stored = runtime.session.responses.get(event.seq);
    if (stored) {
      const original = runtime.processed.get(event.seq);
      if (original && !samePayload(original, event)) {
        return { ok: false, status: 409, error: { error: 'PAYLOAD_MISMATCH' } };
      }
      return { ok: true, response: stored };
    }

    // A seq delivered twice with a different payload, before it was handled.
    const parked = runtime.pending.get(event.seq);
    if (parked && !samePayload(parked, event)) {
      return { ok: false, status: 409, error: { error: 'PAYLOAD_MISMATCH' } };
    }

    // Put the event in its place in the night.
    const ordered = await this.order(runtime, event);
    if (ordered.mismatch) {
      return { ok: false, status: 409, error: { error: 'PAYLOAD_MISMATCH' } };
    }
    if (ordered.event === null) {
      // The night moved past this seq and we never answered it.
      return { ok: false, status: 409, error: { error: 'STALE_SEQ' } };
    }

    const toProcess = ordered.event;

    const outcome = await this.withLock(event.session_id, async () => {
      const session = runtime.session;

      // Another request may have answered this seq while we waited.
      const answered = session.responses.get(toProcess.seq);
      if (answered) {
        return { ok: true, response: answered } satisfies ProcessOutcome;
      }

      // The night moved past this seq while we were waiting.
      if (toProcess.seq < session.nextSeq && !session.responses.has(toProcess.seq)) {
        return { ok: false, status: 409, error: { error: 'STALE_SEQ' } } satisfies ProcessOutcome;
      }

      try {
        const response = await handle(session, toProcess);
        this.apply(runtime, toProcess);
        // The event took its turn; the cursor moves on.
        this.advance(runtime, toProcess.seq + 1);
        return { ok: true, response } satisfies ProcessOutcome;
      } catch (err) {
        // 422 COMPILATION_FAILED takes its seq's turn (Problem Statement §8.4).
        if (err instanceof CompilationError) {
          this.apply(runtime, toProcess);
          this.advance(runtime, toProcess.seq + 1);
          return {
            ok: false,
            status: 422,
            error: { error: 'COMPILATION_FAILED' },
          } satisfies ProcessOutcome;
        }
        throw err;
      }
    });

    if (outcome.ok) {
      runtime.session.responses.set(toProcess.seq, outcome.response);
      runtime.processed.set(toProcess.seq, toProcess);
    }

    return outcome;
  }

  /** Remove a night once it is over. */
  close(sessionId: string): void {
    this.runtimes.delete(sessionId);
  }

  /** Release every pending waiter, used when the service shuts down. */
  drain(): void {
    for (const runtime of this.runtimes.values()) {
      for (const set of runtime.waiters.values()) {
        for (const waiter of set) {
          clearTimeout(waiter.timer);
        }
      }
      runtime.waiters.clear();
    }
  }
}

/**
 * Compare the payload of two events with the same seq.
 *
 * The envelope fields are compared; `received_at` is ignored because the
 * network may deliver the same event with a different arrival time.
 */
export function samePayload(a: Event, b: Event): boolean {
  return canonical(a) === canonical(b);
}

function canonical(event: Event): string {
  const { received_at: _receivedAt, ...rest } = event;
  return JSON.stringify(sortValue(rest));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}
