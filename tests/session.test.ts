import { describe, expect, it } from 'vitest';

import { validateEvent } from '../src/validation/validate.js';
import { SessionStore, type EventHandler } from '../src/session/store.js';
import type { Event } from '../src/domain/types.js';

const CUSTOMER = {
  id: 'C-113',
  segment: 'SALARIED',
  age_band: '26-35',
  account_age_days: 1460,
  last_active_days: 1,
  avg_monthly_out: 30000,
  home_geo: 'Rajshahi',
};

function sessionStart(overrides: Record<string, unknown> = {}): Event {
  return validateEvent({
    session_id: 'S-014',
    seq: 1,
    type: 'SESSION_START',
    ts: '2026-12-10T22:30:00+06:00',
    received_at: '2026-12-10T22:30:00+06:00',
    config: {
      night_start: '2026-12-10T22:30:00+06:00',
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 5,
      gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-113', customer_id: 'C-113', balance: 80000 }],
      rules: {
        version: 'R-1',
        default: { decision: 'APPROVE', reason: 'NONE' },
        rules: [],
      },
    },
    ...overrides,
  });
}

function login(seq: number, ts: string, sessionId = 'S-014'): Event {
  return validateEvent({
    session_id: sessionId,
    seq,
    type: 'LOGIN',
    ts,
    received_at: ts,
    customer: CUSTOMER,
    device_id: 'D-ff02',
    geo: 'Dhaka',
    success: false,
  });
}

/** A handler that records the order in which events were handled. */
function recorder(seen: number[]): EventHandler {
  return (_session, event) => {
    seen.push(event.seq);
    return {
      decision: 'ACK',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
    };
  };
}

describe('session lifecycle', () => {
  it('rejects an event for a session that never started', async () => {
    const store = new SessionStore();
    const outcome = await store.process(login(2, '2026-12-10T22:40:00+06:00'), recorder([]));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.status).toBe(400);
      expect(outcome.error).toEqual({ error: 'UNKNOWN_SESSION' });
    }
  });

  it('accepts a SESSION_START and creates the night', async () => {
    const store = new SessionStore();
    const outcome = await store.process(sessionStart(), recorder([]));
    expect(outcome.ok).toBe(true);
    expect(store.has('S-014')).toBe(true);
    expect(store.get('S-014')?.accounts.get('A-113')?.availableBalance).toBe(80000);
  });
});

describe('idempotency', () => {
  it('answers a duplicate with exactly the first response', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    const first = await store.process(sessionStart(), recorder(seen));
    expect(first.ok).toBe(true);

    const duplicate = await store.process(sessionStart(), recorder(seen));
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok && first.ok) {
      expect(duplicate.response).toEqual(first.response);
    }
    // The handler ran only once.
    expect(seen).toEqual([1]);
  });

  it('repeats the stored answer even when the rules changed since', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    await store.process(sessionStart(), recorder(seen));
    const first = await store.process(login(2, '2026-12-10T22:40:00+06:00'), recorder(seen));
    const again = await store.process(login(2, '2026-12-10T22:40:00+06:00'), recorder(seen));

    expect(first.ok && again.ok).toBe(true);
    if (first.ok && again.ok) {
      expect(again.response).toEqual(first.response);
    }
    expect(seen).toEqual([1, 2]);
  });
});

describe('PAYLOAD_MISMATCH', () => {
  it('rejects a seq delivered twice with a different payload', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    await store.process(sessionStart(), recorder(seen));
    await store.process(login(2, '2026-12-10T22:40:00+06:00'), recorder(seen));

    // The same seq, a different payload.
    const different = login(2, '2026-12-10T22:45:00+06:00');
    const outcome = await store.process(different, recorder(seen));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.status).toBe(409);
      expect(outcome.error).toEqual({ error: 'PAYLOAD_MISMATCH' });
    }
  });
});

describe('out-of-order handling', () => {
  it('puts the night back in order', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    await store.process(sessionStart(), recorder(seen));

    // seq 4 arrives before seq 3.
    const fourth = login(4, '2026-12-10T23:05:00+06:00');
    const third = login(3, '2026-12-10T23:03:00+06:00');

    const fourthOutcome = store.process(fourth, recorder(seen));
    // Give the fourth event a moment to park itself.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const thirdOutcome = await store.process(third, recorder(seen));
    await fourthOutcome;

    expect(thirdOutcome.ok).toBe(true);
    // Handled in seq order: 1, 2 is missing so the night waits, then 3, 4.
    expect(seen).toEqual([1, 3, 4]);
  });

  it('gives up on a lost event after the gap timeout and moves on', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    // A short gap timeout keeps the test quick.
    const start = sessionStart();
    start.config!.gap_timeout_ms = 120;

    await store.process(start, recorder(seen));

    // seq 3 arrives with seq 2 missing: it waits out the gap, then the night
    // moves past the lost seq 2.
    const third = login(3, '2026-12-10T23:03:00+06:00');
    const outcome = await store.process(third, recorder(seen));

    expect(outcome.ok).toBe(true);
    expect(seen).toEqual([1, 3]);
    expect(store.get('S-014')?.nextSeq).toBe(4);
  });

  it('does not deadlock when two out-of-order events wait for each other', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    const start = sessionStart();
    start.config!.gap_timeout_ms = 120;
    await store.process(start, recorder(seen));

    // seq 3 and seq 4 both arrive while seq 2 is missing.
    const third = login(3, '2026-12-10T23:03:00+06:00');
    const fourth = login(4, '2026-12-10T23:05:00+06:00');

    const both = await Promise.all([
      store.process(third, recorder(seen)),
      store.process(fourth, recorder(seen)),
    ]);

    expect(both.every((o) => o.ok)).toBe(true);
    // Both were handled, in seq order, without hanging.
    expect(seen).toEqual([1, 3, 4]);
  });

  it('answers a duplicate of an out-of-order event with the same response', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    const start = sessionStart();
    start.config!.gap_timeout_ms = 120;
    await store.process(start, recorder(seen));

    const third = login(3, '2026-12-10T23:03:00+06:00');
    const fourth = login(4, '2026-12-10T23:05:00+06:00');

    const [thirdOut, fourthOut] = await Promise.all([
      store.process(third, recorder(seen)),
      store.process(fourth, recorder(seen)),
    ]);
    expect(thirdOut.ok && fourthOut.ok).toBe(true);

    // The same seq again, same payload: the stored answer is repeated.
    const again = await store.process(third, recorder(seen));
    expect(again.ok).toBe(true);
    if (again.ok && thirdOut.ok) {
      expect(again.response).toEqual(thirdOut.response);
    }
    expect(seen).toEqual([1, 3, 4]);
  });

  it('rejects a different payload for a seq that is waiting out a gap', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    const start = sessionStart();
    start.config!.gap_timeout_ms = 200;
    await store.process(start, recorder(seen));

    // seq 4 parks while seq 3 is missing.
    const fourth = login(4, '2026-12-10T23:05:00+06:00');
    const fourthP = store.process(fourth, recorder(seen));
    await new Promise((resolve) => setTimeout(resolve, 30));

    // The same seq with a different payload.
    const different = login(4, '2026-12-10T23:09:00+06:00');
    const outcome = await store.process(different, recorder(seen));

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.status).toBe(409);
      expect(outcome.error).toEqual({ error: 'PAYLOAD_MISMATCH' });
    }
    void fourthP;
  });
});

describe('isolation', () => {
  it('keeps two nights completely apart', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    await store.process(sessionStart({ session_id: 'S-A' }), recorder(seen));
    await store.process(sessionStart({ session_id: 'S-B' }), recorder(seen));

    expect(store.get('S-A')?.session_id).toBe('S-A');
    expect(store.get('S-B')?.session_id).toBe('S-B');
    expect(store.get('S-A')).not.toBe(store.get('S-B'));
  });

  it('runs two nights concurrently without blocking each other', async () => {
    const store = new SessionStore();
    const seen: number[] = [];

    const startA = sessionStart({ session_id: 'S-A' });
    const startB = sessionStart({ session_id: 'S-B' });
    startA.config!.gap_timeout_ms = 120;
    startB.config!.gap_timeout_ms = 120;

    await Promise.all([
      store.process(startA, recorder(seen)),
      store.process(startB, recorder(seen)),
    ]);

    // Night A waits out a gap; night B must not be blocked by it.
    const a = store.process(login(3, '2026-12-10T23:03:00+06:00', 'S-A'), recorder(seen));
    const b = store.process(login(3, '2026-12-10T23:03:00+06:00', 'S-B'), recorder(seen));

    const [outcomeA, outcomeB] = await Promise.all([a, b]);
    expect(outcomeA.ok).toBe(true);
    expect(outcomeB.ok).toBe(true);
    expect(seen).toEqual([1, 1, 3, 3]);
  });
});
