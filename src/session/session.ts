/**
 * Session state for one simulated night (Problem Statement §2, §6).
 *
 * One session is one night. Nothing carries over from one night to another,
 * and nights run concurrently, so every session owns its own state.
 *
 * Concurrency model
 * -----------------
 * Each session has its own mutex, but the mutex is never held while waiting
 * for a missing event. Two requests for the same session therefore never
 * block each other while one of them waits out the gap timeout; only the
 * short "apply the event" step is serialized.
 */

import type {
  CompiledRuleset,
  DecisionResponse,
  Event,
  RawRuleset,
  RuleDecision,
} from '../domain/types.js';

// ---------------------------------------------------------------------------
// Account ledger
// ---------------------------------------------------------------------------

export interface AccountState {
  account_id: string;
  customer_id: string;
  /** Opening balance from config.accounts. */
  openingBalance: number;
  /**
   * Available balance: what the customer can still spend.
   *
   * APPROVE on a money-out event debits the amount, HOLD reserves it, and
   * DECLINE changes nothing (Problem Statement §10.1).
   */
  availableBalance: number;
  frozen: boolean;
  /** Amounts currently reserved by open holds. */
  reserved: number;
}

// ---------------------------------------------------------------------------
// Holds
// ---------------------------------------------------------------------------

export interface HoldRecord {
  seq: number;
  account_id: string;
  amount: number;
  /** Hour of the event's ts, by the Dhaka clock - the capacity bucket. */
  hour: number;
  resolved: boolean;
}

// ---------------------------------------------------------------------------
// History entry
// ---------------------------------------------------------------------------

/**
 * One processed event, kept in seq order.
 *
 * Features read this history (Rule Language §1.6): "history is every valid,
 * non-duplicate event already processed in this night, in seq order".
 */
export interface HistoryEntry {
  event: Event;
  seq: number;
  /** Epoch milliseconds of the event's ts. */
  tsMs: number;
  /** The customer's own account, for the features keyed on account_id. */
  account_id?: string;
  customer_id?: string;
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export interface Session {
  session_id: string;
  config: {
    night_start: string;
    night_end: string;
    hold_capacity_per_hour: number;
    gap_timeout_ms: number;
  };

  accounts: Map<string, AccountState>;
  /** Rules in force. Null means the ruleset could not be compiled. */
  ruleset: CompiledRuleset | null;
  /** The raw ruleset of the last successful compile, for logging. */
  rulesetVersion: string | null;

  /** Every event processed in this night, in seq order. */
  history: HistoryEntry[];
  /** Stored responses, keyed by seq, for idempotent duplicate replies. */
  responses: Map<number, DecisionResponse>;
  /** Payee accounts confirmed as fraudsters by a FRAUD verdict. */
  confirmedFraudPayees: Set<string>;

  /** Open holds, keyed by the seq of the held event. */
  holds: Map<number, HoldRecord>;
  /** Holds taken per hour of the night, by the Dhaka clock. */
  holdsPerHour: Map<number, number>;

  /** The next seq the night expects. */
  nextSeq: number;
  /** Payee first-seen dates, keyed by "<customer>|<payee>". */
  firstSeen: Map<string, string>;

  /** Whether SESSION_END has been processed. */
  ended: boolean;
}

/** Build a fresh session from a SESSION_START config. */
export function createSession(event: Event): Session {
  const config = event.config;
  if (!config) {
    throw new Error('SESSION_START without config');
  }

  const accounts = new Map<string, AccountState>();
  for (const opening of config.accounts) {
    accounts.set(opening.account_id, {
      account_id: opening.account_id,
      customer_id: opening.customer_id,
      openingBalance: opening.balance,
      availableBalance: opening.balance,
      frozen: false,
      reserved: 0,
    });
  }

  return {
    session_id: event.session_id,
    config: {
      night_start: config.night_start,
      night_end: config.night_end,
      hold_capacity_per_hour: config.hold_capacity_per_hour,
      gap_timeout_ms: config.gap_timeout_ms,
    },
    accounts,
    ruleset: null,
    rulesetVersion: null,
    history: [],
    responses: new Map(),
    confirmedFraudPayees: new Set(),
    holds: new Map(),
    holdsPerHour: new Map(),
    nextSeq: 1,
    firstSeen: new Map(),
    ended: false,
  };
}

/** The available balance of an account, or 0 when the account is unknown. */
export function availableBalance(session: Session, accountId: string): number {
  return session.accounts.get(accountId)?.availableBalance ?? 0;
}

/**
 * Take one unit of analyst capacity for the given hour.
 *
 * "Only final HOLDs use capacity; a HOLD turned into APPROVE at step 5 does
 * not" (Problem Statement §10.3), so this is called only once a HOLD is
 * final.
 */
export function hasHoldCapacity(session: Session, hour: number): boolean {
  const used = session.holdsPerHour.get(hour) ?? 0;
  return used < session.config.hold_capacity_per_hour;
}

export function consumeHoldCapacity(session: Session, hour: number): void {
  session.holdsPerHour.set(hour, (session.holdsPerHour.get(hour) ?? 0) + 1);
}

/** The decision a ruleset falls back to (Rule Language §1.2). */
export function defaultDecision(session: Session): {
  decision: RuleDecision;
  reason: string;
} {
  return session.ruleset ? session.ruleset.default : { decision: 'APPROVE', reason: 'NONE' };
}

/** Key used for the per-customer, per-payee first-seen map. */
export function firstSeenKey(customerId: string, payeeAccountId: string): string {
  return `${customerId}|${payeeAccountId}`;
}

export type { RawRuleset };
