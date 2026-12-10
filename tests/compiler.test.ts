import { describe, expect, it } from 'vitest';

import { compileRule } from '../src/compiler/compiler.js';
import { compileRuleset } from '../src/compiler/ruleset.js';
import type { CompiledRule, RawRuleset } from '../src/domain/types.js';

/**
 * The two rulesets of Night 0 (Rule Language §1.7) and the exact rules the
 * desk says they compile to (Rule Language §1.8).
 */

const R1_TEXT =
  "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.";

const R2_ATO02_TEXT =
  "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.";

const R2_ATO03_TEXT =
  'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.';

const EXPECTED_R1: CompiledRule = {
  id: 'R-ATO-02',
  when: {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      {
        any: [
          { fact: 'event.amount', op: 'gte', value: 50000 },
          { fact: 'f.out_count_10m', op: 'gte', value: 1 },
        ],
      },
    ],
  },
  then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
  stop: true,
};

const EXPECTED_R2_ATO02: CompiledRule = {
  id: 'R-ATO-02',
  when: {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      {
        any: [
          { fact: 'event.amount', op: 'gte', value: 50000 },
          { fact: 'f.out_count_10m', op: 'gte', value: 1 },
        ],
      },
    ],
  },
  then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
  stop: true,
};

const EXPECTED_R2_ATO03: CompiledRule = {
  id: 'R-ATO-03',
  when: {
    all: [
      { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    ],
  },
  then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
  stop: false,
};

describe('Night 0 ruleset R-1 (Rule Language §1.7)', () => {
  it('compiles R-ATO-02 to the published rule', () => {
    const compiled = compileRule('R-ATO-02', R1_TEXT);
    expect(compiled).toEqual(EXPECTED_R1);
  });
});

describe('Night 0 ruleset R-2 (Rule Language §1.7)', () => {
  it('compiles R-ATO-02 to the published rule', () => {
    const compiled = compileRule('R-ATO-02', R2_ATO02_TEXT);
    expect(compiled).toEqual(EXPECTED_R2_ATO02);
  });

  it('compiles R-ATO-03 to the published rule', () => {
    const compiled = compileRule('R-ATO-03', R2_ATO03_TEXT);
    expect(compiled).toEqual(EXPECTED_R2_ATO03);
  });

  it('compiles the whole ruleset in priority order', () => {
    const raw: RawRuleset = {
      version: 'R-2',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        { id: 'R-ATO-02', priority: 10, enabled: true, text: R2_ATO02_TEXT },
        { id: 'R-ATO-03', priority: 20, enabled: true, text: R2_ATO03_TEXT },
      ],
    };

    const compiled = compileRuleset(raw);
    expect(compiled.rules.map((rule) => rule.id)).toEqual(['R-ATO-02', 'R-ATO-03']);
    expect(compiled.rules[0]).toEqual(EXPECTED_R2_ATO02);
    expect(compiled.rules[1]).toEqual(EXPECTED_R2_ATO03);
  });
});

describe('operator and value forms (Rule Language §1.4, §1.7)', () => {
  it('reads "is one of" as in', () => {
    const compiled = compileRule(
      'R-T',
      'If the rail is one of "NPSB", "RTGS", then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({
      fact: 'event.rail',
      op: 'in',
      value: ['NPSB', 'RTGS'],
    });
  });

  it('reads "is none of" as not_in', () => {
    const compiled = compileRule(
      'R-T',
      'If the rail is none of "NPSB", then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({
      fact: 'event.rail',
      op: 'not_in',
      value: ['NPSB'],
    });
  });

  it('reads "is not equal to" as neq', () => {
    const compiled = compileRule(
      'R-T',
      'If the amount is not equal to 1000, then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({ fact: 'event.amount', op: 'neq', value: 1000 });
  });

  it('reads "is missing or null" as is_missing', () => {
    const compiled = compileRule(
      'R-T',
      'If the memo is missing or null, then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({ fact: 'event.memo', op: 'is_missing' });
  });

  it('reads "contains any of these, ignoring case" as contains_any', () => {
    const compiled = compileRule(
      'R-T',
      'If the memo contains any of these, ignoring case: "bonus", "gift", then decline it as social engineering scam, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({
      fact: 'event.memo',
      op: 'contains_any',
      value: ['bonus', 'gift'],
    });
  });

  it('reads "more than" as gt and "less than" as lt', () => {
    const gt = compileRule(
      'R-T',
      'If the amount is more than 5000, then decline it as card testing, and keep checking the rest.',
    );
    expect(gt.when).toEqual({ fact: 'event.amount', op: 'gt', value: 5000 });

    const lt = compileRule(
      'R-T',
      'If the amount is less than 5000, then decline it as card testing, and keep checking the rest.',
    );
    expect(lt.when).toEqual({ fact: 'event.amount', op: 'lt', value: 5000 });
  });

  it('reads "no more than" as lte and "at least" as gte', () => {
    const lte = compileRule(
      'R-T',
      'If the amount is no more than 5000, then decline it as card testing, and keep checking the rest.',
    );
    expect(lte.when).toEqual({ fact: 'event.amount', op: 'lte', value: 5000 });

    const gte = compileRule(
      'R-T',
      'If the amount is at least 5000, then decline it as card testing, and keep checking the rest.',
    );
    expect(gte.when).toEqual({ fact: 'event.amount', op: 'gte', value: 5000 });
  });

  it('keeps the case of a quoted value', () => {
    const compiled = compileRule(
      'R-T',
      'If the merchant category is "GROCERY", then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({
      fact: 'event.merchant.category',
      op: 'eq',
      value: 'GROCERY',
    });
  });

  it('keeps a typed value typed', () => {
    const compiled = compileRule(
      'R-T',
      'If the payee is new equals the number 1, then decline it as card testing, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({
      fact: 'counterparty.is_new',
      op: 'eq',
      value: 1,
    });
  });
});

describe('outcome forms (Rule Language §1.7)', () => {
  it('reads "hold it for the analysts" as HOLD', () => {
    const compiled = compileRule(
      'R-T',
      'If the amount is more than 5000, hold it for the analysts as mule activity, and keep checking the rest.',
    );
    expect(compiled.then).toEqual({
      decision: 'HOLD',
      reason: 'MULE_ACTIVITY',
      freeze: false,
    });
    expect(compiled.stop).toBe(false);
  });

  it('reads "approve it" as APPROVE', () => {
    const compiled = compileRule(
      'R-T',
      'If the amount is more than 5000, approve it with no fraud reason, and keep checking the rest.',
    );
    expect(compiled.then).toEqual({
      decision: 'APPROVE',
      reason: 'NONE',
      freeze: false,
    });
  });

  it('reads "and freeze the account" as freeze', () => {
    const compiled = compileRule(
      'R-T',
      'If the amount is more than 5000, decline it as dormant reactivation and freeze the account, and keep checking the rest.',
    );
    expect(compiled.then.freeze).toBe(true);
  });

  it('reads "do not check any further rules" as stop', () => {
    const compiled = compileRule(
      'R-T',
      "If the amount is more than 5000, decline it as card testing, and don't check any further rules.",
    );
    expect(compiled.stop).toBe(true);
  });

  it('accepts the outcome before the condition', () => {
    const compiled = compileRule(
      'R-T',
      'Decline it as an account takeover when the amount is more than 5000, and keep checking the rest.',
    );
    expect(compiled.when).toEqual({ fact: 'event.amount', op: 'gt', value: 5000 });
    expect(compiled.then.decision).toBe('DECLINE');
    expect(compiled.then.reason).toBe('ACCOUNT_TAKEOVER');
  });
});

describe('refusing to compile', () => {
  it('refuses a rule whose condition cannot be read', () => {
    expect(() =>
      compileRule(
        'R-T',
        'If the customer feels risky, then decline it as card testing, and keep checking the rest.',
      ),
    ).toThrow();
  });

  it('refuses a rule with no outcome', () => {
    expect(() =>
      compileRule('R-T', 'If the amount is more than 5000, then keep checking the rest.'),
    ).toThrow();
  });

  it('refuses a rule that does not say whether to stop', () => {
    expect(() =>
      compileRule('R-T', 'If the amount is more than 5000, then decline it as card testing.'),
    ).toThrow();
  });

  it('refuses a rule with no condition', () => {
    expect(() =>
      compileRule('R-T', 'Decline it as card testing, and keep checking the rest.'),
    ).toThrow();
  });
});
