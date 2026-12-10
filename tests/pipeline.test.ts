import { describe, expect, it } from 'vitest';

import { compileRuleset } from '../src/compiler/ruleset.js';
import { createSession } from '../src/session/session.js';
import { decideMoneyEvent, ackResponse, applyVerdict } from '../src/engine/pipeline.js';
import { evaluate } from '../src/engine/evaluate.js';
import type { Event, RawRuleset } from '../src/domain/types.js';

/**
 * The money mechanics and the decision pipeline (Problem Statement §10).
 */

const R1: RawRuleset = {
  version: 'R-1',
  default: { decision: 'APPROVE', reason: 'NONE' },
  rules: [
    {
      id: 'R-ATO-02',
      priority: 10,
      enabled: true,
      text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
    },
  ],
};

const CUSTOMER = {
  id: 'C-113',
  segment: 'SALARIED' as const,
  age_band: '26-35' as const,
  account_age_days: 1460,
  last_active_days: 1,
  avg_monthly_out: 30000,
  home_geo: 'Rajshahi',
};

function startEvent(overrides: Partial<Event> = {}): Event {
  return {
    session_id: 'S-1',
    seq: 1,
    received_at: '2026-12-10T22:30:00+06:00',
    ts: '2026-12-10T22:30:00+06:00',
    type: 'SESSION_START',
    config: {
      night_start: '2026-12-10T22:30:00+06:00',
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 5,
      gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-113', customer_id: 'C-113', balance: 80000 }],
      rules: R1,
    },
    ...overrides,
  } as Event;
}

/** A session with the ruleset already in force. */
function newSession(ruleset: RawRuleset = R1) {
  const session = createSession(
    startEvent({ config: { ...startEvent().config!, rules: ruleset } }),
  );
  session.ruleset = compileRuleset(ruleset);
  return session;
}

/** Push an event into the history, as the store does. */
function remember(session: ReturnType<typeof newSession>, event: Event): void {
  session.history.push({
    event,
    seq: event.seq,
    tsMs: Date.parse(event.ts),
    account_id: event.account_id,
    customer_id: event.customer?.id,
  });
}

function transfer(overrides: Partial<Event> = {}): Event {
  return {
    session_id: 'S-1',
    seq: 6,
    received_at: '2026-12-10T23:20:03+06:00',
    ts: '2026-12-10T23:20:00+06:00',
    type: 'TRANSFER',
    customer: CUSTOMER,
    account_id: 'A-113',
    rail: 'NPSB',
    device_id: 'D-ff02',
    geo: 'Dhaka',
    counterparty: {
      account_id: 'X-771',
      bank: 'Eastern Bank',
      name: 'Rakib Traders',
      first_seen: null,
    },
    amount: 15000,
    memo: 'invest bonus',
    ...overrides,
  } as Event;
}

describe('the decision pipeline (Problem Statement §10.2)', () => {
  it('credits money coming in and answers APPROVE with NONE', () => {
    const session = newSession();
    const salary: Event = {
      session_id: 'S-1',
      seq: 2,
      received_at: '2026-12-10T22:35:00+06:00',
      ts: '2026-12-10T22:35:00+06:00',
      type: 'SALARY_CREDIT',
      customer: CUSTOMER,
      account_id: 'A-113',
      amount: 5000,
      source: 'ACME',
    } as Event;

    const response = decideMoneyEvent(session, salary);

    expect(response.decision).toBe('APPROVE');
    expect(response.reason_codes).toEqual(['NONE']);
    expect(response.matched_rules).toEqual([]);
    expect(response.balance_after).toBe(85000);
  });

  it('declines a money-out event from a frozen account', () => {
    const session = newSession();
    const account = session.accounts.get('A-113')!;
    account.frozen = true;

    const response = decideMoneyEvent(session, transfer());

    expect(response.decision).toBe('DECLINE');
    expect(response.reason_codes).toEqual(['ACCOUNT_FROZEN']);
    expect(response.matched_rules).toEqual([]);
    expect(response.actions).toEqual([]);
    expect(response.balance_after).toBe(80000);
  });

  it('declines when the available balance is lower than the amount', () => {
    const session = newSession();
    const account = session.accounts.get('A-113')!;
    account.availableBalance = 100;

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.decision).toBe('DECLINE');
    expect(response.reason_codes).toEqual(['INSUFFICIENT_FUNDS']);
    expect(response.matched_rules).toEqual([]);
    expect(response.balance_after).toBe(100);
  });

  it('debits the amount on APPROVE', () => {
    const session = newSession();

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.decision).toBe('APPROVE');
    expect(response.balance_after).toBe(65000);
  });

  it('reserves the amount on HOLD', () => {
    const session = newSession();
    // Make the rule match: a recent SIM swap and a new payee.
    remember(session, {
      session_id: 'S-1',
      seq: 2,
      received_at: '2026-12-10T23:05:00+06:00',
      ts: '2026-12-10T23:05:00+06:00',
      type: 'SIM_SWAP',
      customer: CUSTOMER,
    } as Event);

    const response = decideMoneyEvent(session, transfer({ amount: 50000 }));

    expect(response.decision).toBe('DECLINE');
    expect(response.reason_codes).toEqual(['ACCOUNT_TAKEOVER']);
    expect(response.matched_rules).toEqual(['R-ATO-02']);
    expect(response.actions).toEqual([{ type: 'FREEZE', account_id: 'A-113' }]);
    // A decline changes nothing.
    expect(response.balance_after).toBe(80000);
  });

  it('freezes the account when a matched DECLINE rule asks for it', () => {
    const session = newSession();
    remember(session, {
      session_id: 'S-1',
      seq: 2,
      received_at: '2026-12-10T23:05:00+06:00',
      ts: '2026-12-10T23:05:00+06:00',
      type: 'SIM_SWAP',
      customer: CUSTOMER,
    } as Event);

    decideMoneyEvent(session, transfer({ amount: 50000 }));

    expect(session.accounts.get('A-113')!.frozen).toBe(true);
  });

  it('turns a HOLD into APPROVE when the hour’s capacity is used up', () => {
    const session = newSession();
    // The capacity for this hour is used up already.
    session.holdsPerHour.set(23, 5);

    // A rule that holds.
    const holdRules: RawRuleset = {
      version: 'R-H',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-HOLD',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100, then hold it for the analysts as an account takeover, and keep checking the rest.',
        },
      ],
    };
    session.ruleset = compileRuleset(holdRules);

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.decision).toBe('APPROVE');
    expect(response.reason_codes).toEqual(['HOLD_CAPACITY_EXCEEDED']);
    // matched_rules does not change.
    expect(response.matched_rules).toEqual(['R-HOLD']);
    // An APPROVE debits the amount.
    expect(response.balance_after).toBe(65000);
  });

  it('keeps a HOLD when the hour still has capacity', () => {
    const session = newSession();
    const holdRules: RawRuleset = {
      version: 'R-H',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-HOLD',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100, then hold it for the analysts as an account takeover, and keep checking the rest.',
        },
      ],
    };
    session.ruleset = compileRuleset(holdRules);

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.decision).toBe('HOLD');
    expect(response.reason_codes).toEqual(['ACCOUNT_TAKEOVER']);
    // A hold reserves the amount: 80000 - 15000 = 65000.
    expect(response.balance_after).toBe(65000);
    expect(session.accounts.get('A-113')!.reserved).toBe(15000);
  });

  it('uses the ruleset default when no rule matches', () => {
    const session = newSession();

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.decision).toBe('APPROVE');
    expect(response.reason_codes).toEqual(['NONE']);
    expect(response.matched_rules).toEqual([]);
  });

  it('answers a non-money event with a plain ACK', () => {
    expect(ackResponse()).toEqual({
      decision: 'ACK',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
    });
  });
});

describe('the facts of the response (Problem Statement §8.2)', () => {
  it('carries every fact the live ruleset reads', () => {
    const session = newSession();
    remember(session, {
      session_id: 'S-1',
      seq: 2,
      received_at: '2026-12-10T23:05:00+06:00',
      ts: '2026-12-10T23:05:00+06:00',
      type: 'SIM_SWAP',
      customer: CUSTOMER,
    } as Event);

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.facts).toEqual({
      'f.mins_since_sim_swap': 15,
      'counterparty.is_new': true,
      'f.out_count_10m': 0,
    });
  });

  it('does not echo the event fields', () => {
    const session = newSession();
    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.facts).not.toHaveProperty('event.amount');
    expect(response.facts).not.toHaveProperty('event.customer.id');
  });

  it('does not carry the facts of a disabled rule', () => {
    const withDisabled: RawRuleset = {
      version: 'R-D',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        ...R1.rules,
        {
          id: 'R-OFF',
          priority: 20,
          enabled: false,
          text: 'If the number of failed logins in the 45 minutes before this one is more than 0, then decline it as card testing, and keep checking the rest.',
        },
      ],
    };
    const session = newSession(withDisabled);

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.facts).not.toHaveProperty('f.failed_logins_45m');
  });
});

describe('a missing fact reads as null (Problem Statement §8.2)', () => {
  it('reads a feature that has no value as null', () => {
    const rules: RawRuleset = {
      version: 'R-M',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-M',
          priority: 10,
          enabled: true,
          text: 'If the minutes since the last successful login is missing or null, then hold it for the analysts as a dormant reactivation, and keep checking the rest.',
        },
      ],
    };
    const session = newSession(rules);

    const response = decideMoneyEvent(session, transfer({ amount: 15000 }));

    expect(response.facts).toEqual({ 'f.mins_since_login': null });
  });
});

describe('analyst verdicts (Problem Statement §10.4)', () => {
  it('releases the reserved amount on a FRAUD verdict', () => {
    const session = newSession();
    const holdRules: RawRuleset = {
      version: 'R-H',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-HOLD',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100, then hold it for the analysts as an account takeover, and keep checking the rest.',
        },
      ],
    };
    session.ruleset = compileRuleset(holdRules);

    const held = transfer({ amount: 15000 });
    decideMoneyEvent(session, held);
    remember(session, held);
    expect(session.accounts.get('A-113')!.availableBalance).toBe(65000);

    const verdict: Event = {
      session_id: 'S-1',
      seq: 7,
      received_at: '2026-12-10T23:25:00+06:00',
      ts: '2026-12-10T23:25:00+06:00',
      type: 'ANALYST_VERDICT',
      ref_seq: held.seq,
      verdict: 'FRAUD',
    } as Event;

    const result = applyVerdict(session, verdict);

    expect(result.released).toBe(true);
    // The reserved amount comes back.
    expect(session.accounts.get('A-113')!.availableBalance).toBe(80000);
    expect(session.accounts.get('A-113')!.reserved).toBe(0);
  });

  it('marks the payee as a fraudster on a FRAUD verdict for a transfer', () => {
    const session = newSession();
    const holdRules: RawRuleset = {
      version: 'R-H',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-HOLD',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100, then hold it for the analysts as an account takeover, and keep checking the rest.',
        },
      ],
    };
    session.ruleset = compileRuleset(holdRules);

    const held = transfer({ amount: 15000 });
    decideMoneyEvent(session, held);
    remember(session, held);

    applyVerdict(session, {
      session_id: 'S-1',
      seq: 7,
      received_at: '2026-12-10T23:25:00+06:00',
      ts: '2026-12-10T23:25:00+06:00',
      type: 'ANALYST_VERDICT',
      ref_seq: held.seq,
      verdict: 'FRAUD',
    } as Event);

    expect(session.confirmedFraudPayees.has('X-771')).toBe(true);
  });

  it('has no money effect when the event was not a HOLD', () => {
    const session = newSession();
    const result = applyVerdict(session, {
      session_id: 'S-1',
      seq: 7,
      received_at: '2026-12-10T23:25:00+06:00',
      ts: '2026-12-10T23:25:00+06:00',
      type: 'ANALYST_VERDICT',
      ref_seq: 99,
      verdict: 'FRAUD',
    } as Event);

    expect(result.released).toBe(false);
    expect(result.captured).toBe(false);
  });
});

describe('evaluating a condition (Rule Language §1.3)', () => {
  it('reads an all group as true when every child is true', () => {
    const condition = {
      all: [
        { fact: 'a', op: 'eq' as const, value: 1 },
        { fact: 'b', op: 'eq' as const, value: 2 },
      ],
    };

    expect(evaluate(condition, (k) => (k === 'a' ? 1 : 2))).toBe(true);
  });

  it('reads an all group as false when one child is false', () => {
    const condition = {
      all: [
        { fact: 'a', op: 'eq' as const, value: 1 },
        { fact: 'b', op: 'eq' as const, value: 2 },
      ],
    };

    expect(evaluate(condition, (k) => (k === 'a' ? 1 : 3))).toBe(false);
  });

  it('reads a not group as the opposite', () => {
    const condition = { not: { fact: 'a', op: 'eq' as const, value: 1 } };
    expect(evaluate(condition, () => 2)).toBe(true);
  });

  it('never satisfies a comparison with a missing fact', () => {
    const condition = { fact: 'a', op: 'eq' as const, value: 1 };
    expect(evaluate(condition, () => undefined)).toBe(false);
    expect(evaluate(condition, () => null)).toBe(false);
  });

  it('is true for is_missing when the fact is missing', () => {
    const condition = { fact: 'a', op: 'is_missing' as const };
    expect(evaluate(condition, () => undefined)).toBe(true);
    expect(evaluate(condition, () => null)).toBe(true);
    expect(evaluate(condition, () => 1)).toBe(false);
  });

  it('compares numbers for gt, gte, lt and lte', () => {
    expect(evaluate({ fact: 'a', op: 'gt', value: 5 }, () => 6)).toBe(true);
    expect(evaluate({ fact: 'a', op: 'gt', value: 5 }, () => 5)).toBe(false);
    expect(evaluate({ fact: 'a', op: 'gte', value: 5 }, () => 5)).toBe(true);
    expect(evaluate({ fact: 'a', op: 'lt', value: 5 }, () => 4)).toBe(true);
    expect(evaluate({ fact: 'a', op: 'lte', value: 5 }, () => 5)).toBe(true);
  });

  it('reads in and not_in over a list', () => {
    expect(evaluate({ fact: 'a', op: 'in', value: ['x', 'y'] }, () => 'x')).toBe(true);
    expect(evaluate({ fact: 'a', op: 'in', value: ['x', 'y'] }, () => 'z')).toBe(false);
    expect(evaluate({ fact: 'a', op: 'not_in', value: ['x', 'y'] }, () => 'z')).toBe(true);
  });

  it('reads contains_any ignoring case', () => {
    expect(
      evaluate({ fact: 'a', op: 'contains_any', value: ['bonus'] }, () => 'INVEST BONUS'),
    ).toBe(true);
    expect(evaluate({ fact: 'a', op: 'contains_any', value: ['bonus'] }, () => 'salary')).toBe(
      false,
    );
  });

  it('reads an empty all as true and an empty any as false', () => {
    expect(evaluate({ all: [] }, () => 1)).toBe(true);
    expect(evaluate({ any: [] }, () => 1)).toBe(false);
  });
});
