import { describe, expect, it } from 'vitest';

import { ValidationError, validateEvent } from '../src/validation/validate.js';

/** A minimal, valid TRANSFER used as the base for negative cases. */
function baseTransfer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    session_id: 'S-014',
    seq: 2,
    type: 'TRANSFER',
    ts: '2026-12-10T23:20:00+06:00',
    received_at: '2026-12-10T23:20:03+06:00',
    customer: {
      id: 'C-113',
      segment: 'SALARIED',
      age_band: '26-35',
      account_age_days: 1460,
      last_active_days: 1,
      avg_monthly_out: 30000,
      home_geo: 'Rajshahi',
    },
    account_id: 'A-113',
    amount: 15000,
    rail: 'NPSB',
    device_id: 'D-ff02',
    geo: 'Dhaka',
    counterparty: {
      account_id: 'X-771',
      bank: 'Eastern Bank',
      name: 'Rakib Traders',
      first_seen: null,
    },
    memo: 'invest bonus',
    ...overrides,
  };
}

function codeOf(body: unknown): string {
  try {
    validateEvent(body);
  } catch (err) {
    if (err instanceof ValidationError) return err.code;
    throw err;
  }
  throw new Error('expected validation to fail');
}

describe('MALFORMED_JSON', () => {
  it('rejects a non-object body', () => {
    expect(codeOf('not an object')).toBe('MALFORMED_JSON');
    expect(codeOf([1, 2, 3])).toBe('MALFORMED_JSON');
    expect(codeOf(null)).toBe('MALFORMED_JSON');
    expect(codeOf(42)).toBe('MALFORMED_JSON');
  });
});

describe('MISSING_FIELD', () => {
  it('rejects a missing envelope field', () => {
    const body = baseTransfer();
    delete body['session_id'];
    expect(codeOf(body)).toBe('MISSING_FIELD');
  });

  it('rejects a null envelope field', () => {
    expect(codeOf(baseTransfer({ seq: null }))).toBe('MISSING_FIELD');
    expect(codeOf(baseTransfer({ ts: null }))).toBe('MISSING_FIELD');
  });

  it('rejects a missing per-type field', () => {
    const body = baseTransfer();
    delete body['amount'];
    expect(codeOf(body)).toBe('MISSING_FIELD');

    const body2 = baseTransfer();
    delete body2['counterparty'];
    expect(codeOf(body2)).toBe('MISSING_FIELD');
  });

  it('rejects a missing field inside a nested block', () => {
    const body = baseTransfer({
      customer: {
        id: 'C-113',
        segment: 'SALARIED',
        age_band: '26-35',
        account_age_days: 1460,
        last_active_days: 1,
        avg_monthly_out: 30000,
      },
    });
    expect(codeOf(body)).toBe('MISSING_FIELD');
  });

  it('rejects a missing counterparty.first_seen key even though null is allowed', () => {
    const body = baseTransfer({
      counterparty: { account_id: 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders' },
    });
    expect(codeOf(body)).toBe('MISSING_FIELD');
  });

  it('accepts a null first_seen', () => {
    const event = validateEvent(
      baseTransfer({
        counterparty: {
          account_id: 'X-771',
          bank: 'Eastern Bank',
          name: 'Rakib Traders',
          first_seen: null,
        },
      }),
    );
    expect(event.counterparty?.first_seen).toBeNull();
  });

  it('rejects a malformed first_seen date', () => {
    expect(
      codeOf(
        baseTransfer({
          counterparty: {
            account_id: 'X-771',
            bank: 'Eastern Bank',
            name: 'Rakib Traders',
            first_seen: '10-12-2026',
          },
        }),
      ),
    ).toBe('INVALID_FIELD');
  });
});

describe('INVALID_FIELD', () => {
  it('rejects a non-integer amount', () => {
    expect(codeOf(baseTransfer({ amount: 1.5 }))).toBe('INVALID_FIELD');
    expect(codeOf(baseTransfer({ amount: '15000' }))).toBe('INVALID_FIELD');
  });

  it('rejects a non-positive amount', () => {
    expect(codeOf(baseTransfer({ amount: 0 }))).toBe('INVALID_FIELD');
    expect(codeOf(baseTransfer({ amount: -5 }))).toBe('INVALID_FIELD');
  });

  it('rejects an unknown rail', () => {
    expect(codeOf(baseTransfer({ rail: 'SWIFT' }))).toBe('INVALID_FIELD');
  });

  it('rejects a malformed timestamp', () => {
    expect(codeOf(baseTransfer({ ts: '2026-12-10 23:20:00' }))).toBe('INVALID_FIELD');
    expect(codeOf(baseTransfer({ ts: '2026-13-01T00:00:00+06:00' }))).toBe('INVALID_FIELD');
    expect(codeOf(baseTransfer({ ts: '2026-12-10T25:00:00+06:00' }))).toBe('INVALID_FIELD');
    expect(codeOf(baseTransfer({ ts: '2026-12-10T23:20:00+00:00' }))).toBe('INVALID_FIELD');
  });

  it('rejects an impossible calendar date', () => {
    expect(codeOf(baseTransfer({ ts: '2026-02-30T23:20:00+06:00' }))).toBe('INVALID_FIELD');
  });

  it('rejects a wrong-typed nested field', () => {
    expect(codeOf(baseTransfer({ customer: 'C-113' }))).toBe('INVALID_FIELD');
  });

  it('rejects an unknown segment or age band', () => {
    const customer = baseTransfer()['customer'] as Record<string, unknown>;
    expect(codeOf(baseTransfer({ customer: { ...customer, segment: 'VIP' } }))).toBe(
      'INVALID_FIELD',
    );
    expect(codeOf(baseTransfer({ customer: { ...customer, age_band: '70+' } }))).toBe(
      'INVALID_FIELD',
    );
  });

  it('rejects a negative account_age_days', () => {
    const customer = baseTransfer()['customer'] as Record<string, unknown>;
    expect(codeOf(baseTransfer({ customer: { ...customer, account_age_days: -1 } }))).toBe(
      'INVALID_FIELD',
    );
  });
});

describe('UNKNOWN_TYPE', () => {
  it('rejects a type that is not an event type', () => {
    expect(codeOf(baseTransfer({ type: 'WIRE_TRANSFER' }))).toBe('UNKNOWN_TYPE');
    expect(codeOf(baseTransfer({ type: 'transfer' }))).toBe('UNKNOWN_TYPE');
  });
});

describe('valid events', () => {
  it('accepts the Night 0 TRANSFER', () => {
    const event = validateEvent(baseTransfer());
    expect(event.type).toBe('TRANSFER');
    expect(event.amount).toBe(15000);
    expect(event.counterparty?.first_seen).toBeNull();
    expect(event.memo).toBe('invest bonus');
  });

  it('accepts a transfer without a memo', () => {
    const body = baseTransfer();
    delete body['memo'];
    const event = validateEvent(body);
    expect(event.memo).toBeUndefined();
  });

  it('accepts a transfer with a null memo', () => {
    const event = validateEvent(baseTransfer({ memo: null }));
    expect(event.memo).toBeUndefined();
  });

  it('accepts every event type with its required fields', () => {
    const customer = {
      id: 'C-113',
      segment: 'SALARIED',
      age_band: '26-35',
      account_age_days: 1460,
      last_active_days: 1,
      avg_monthly_out: 30000,
      home_geo: 'Rajshahi',
    };
    const envelope = {
      session_id: 'S-014',
      ts: '2026-12-10T23:20:00+06:00',
      received_at: '2026-12-10T23:20:03+06:00',
    };
    const ruleset = {
      version: 'R-1',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [],
    };

    const cases: Array<[string, Record<string, unknown>]> = [
      [
        'LOGIN',
        {
          ...envelope,
          seq: 2,
          type: 'LOGIN',
          customer,
          device_id: 'D-1',
          geo: 'Dhaka',
          success: false,
        },
      ],
      [
        'DEVICE_CHANGE',
        {
          ...envelope,
          seq: 2,
          type: 'DEVICE_CHANGE',
          customer,
          old_device_id: 'D-1',
          new_device_id: 'D-2',
        },
      ],
      ['SIM_SWAP', { ...envelope, seq: 2, type: 'SIM_SWAP', customer }],
      [
        'PASSWORD_RESET',
        {
          ...envelope,
          seq: 2,
          type: 'PASSWORD_RESET',
          customer,
          device_id: 'D-1',
          method: 'SMS_OTP',
        },
      ],
      [
        'BENEFICIARY_ADD',
        {
          ...envelope,
          seq: 2,
          type: 'BENEFICIARY_ADD',
          customer,
          beneficiary: { account_id: 'X-1', bank: 'B', name: 'N' },
        },
      ],
      [
        'MFS_CASHOUT',
        {
          ...envelope,
          seq: 2,
          type: 'MFS_CASHOUT',
          customer,
          account_id: 'A-113',
          amount: 1000,
          agent_id: 'AG-1',
          geo: 'Dhaka',
        },
      ],
      [
        'CARD_TXN',
        {
          ...envelope,
          seq: 2,
          type: 'CARD_TXN',
          customer,
          account_id: 'A-113',
          amount: 100,
          card_id: 'CARD-1',
          merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
          entry_mode: 'POS',
        },
      ],
      [
        'BILL_PAY',
        {
          ...envelope,
          seq: 2,
          type: 'BILL_PAY',
          customer,
          account_id: 'A-113',
          amount: 500,
          biller_category: 'ELECTRICITY',
        },
      ],
      [
        'SALARY_CREDIT',
        {
          ...envelope,
          seq: 2,
          type: 'SALARY_CREDIT',
          customer,
          account_id: 'A-113',
          amount: 30000,
          source: 'ACME',
        },
      ],
      [
        'REMITTANCE_IN',
        {
          ...envelope,
          seq: 2,
          type: 'REMITTANCE_IN',
          customer,
          account_id: 'A-113',
          amount: 900,
          source_country: 'AE',
        },
      ],
      [
        'ANALYST_VERDICT',
        { ...envelope, seq: 2, type: 'ANALYST_VERDICT', ref_seq: 1, verdict: 'FRAUD' },
      ],
      ['RULES_UPDATE', { ...envelope, seq: 2, type: 'RULES_UPDATE', rules: ruleset }],
      ['SESSION_END', { ...envelope, seq: 2, type: 'SESSION_END' }],
    ];

    for (const [type, body] of cases) {
      expect(validateEvent(body).type).toBe(type);
    }
  });

  it('accepts a SESSION_START with a full config', () => {
    const event = validateEvent({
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
    });
    expect(event.config?.accounts[0]?.balance).toBe(80000);
  });
});
