import { describe, expect, it } from 'vitest';

import { computeFeature } from '../src/features/engine.js';
import { readEventField } from '../src/features/fields.js';
import {
  amountPctOfMonthlyAvg,
  counterpartyFirstSeenDays,
  counterpartyIsNew,
  dhakaHour,
  geoIsHome,
} from '../src/features/builtins.js';
import type { Event, EventType } from '../src/domain/types.js';
import type { HistoryEntry } from '../src/session/session.js';

/**
 * The Night 0 night (P-03, session S-014), the events that build the history
 * and the transfer that reads the features.
 */

const CUSTOMER = {
  id: 'C-113',
  segment: 'SALARIED' as const,
  age_band: '26-35' as const,
  account_age_days: 1460,
  last_active_days: 1,
  avg_monthly_out: 30000,
  home_geo: 'Rajshahi',
};

function event(partial: Partial<Event> & Pick<Event, 'type' | 'ts' | 'seq'>): Event {
  return {
    session_id: 'S-014',
    received_at: partial.ts,
    ...partial,
  } as Event;
}

function entry(e: Event): HistoryEntry {
  return {
    event: e,
    seq: e.seq,
    tsMs: Date.parse(e.ts),
    account_id: e.account_id,
    customer_id: e.customer?.id,
  };
}

const FAILED_LOGIN_1 = event({
  type: 'LOGIN',
  seq: 2,
  ts: '2026-12-10T22:40:00+06:00',
  customer: CUSTOMER,
  device_id: 'D-ff02',
  geo: 'Dhaka',
  success: false,
});

const FAILED_LOGIN_2 = event({
  type: 'LOGIN',
  seq: 3,
  ts: '2026-12-10T23:03:00+06:00',
  customer: CUSTOMER,
  device_id: 'D-ff02',
  geo: 'Dhaka',
  success: false,
});

const SIM_SWAP = event({
  type: 'SIM_SWAP',
  seq: 4,
  ts: '2026-12-10T23:05:00+06:00',
  customer: CUSTOMER,
});

const TRANSFER = event({
  type: 'TRANSFER',
  seq: 6,
  ts: '2026-12-10T23:20:00+06:00',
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
});

const HISTORY: HistoryEntry[] = [FAILED_LOGIN_1, FAILED_LOGIN_2, SIM_SWAP].map(entry);

const CONTEXT = {
  current: TRANSFER,
  now: Date.parse(TRANSFER.ts),
  history: HISTORY,
};

describe('Night 0 features (Rule Language §1.6, §2)', () => {
  it('reads f.mins_since_sim_swap as 15', () => {
    expect(computeFeature('f.mins_since_sim_swap', CONTEXT)).toBe(15);
  });

  it('reads counterparty.is_new as true when first_seen is null', () => {
    expect(counterpartyIsNew(TRANSFER)).toBe(true);
  });

  it('reads f.out_count_10m as 0 when nothing went out in the window', () => {
    expect(computeFeature('f.out_count_10m', CONTEXT)).toBe(0);
  });

  it('reads f.failed_logins_45m as 2', () => {
    expect(computeFeature('f.failed_logins_45m', CONTEXT)).toBe(2);
  });
});

describe('the window is inclusive at both ends (Rule Language §1.6 item 4)', () => {
  it('counts an event exactly on the window edge', () => {
    // 10 minutes before the transfer is 23:10.
    const onEdge = event({
      type: 'BILL_PAY',
      seq: 5,
      ts: '2026-12-10T23:10:00+06:00',
      customer: CUSTOMER,
      account_id: 'A-113',
      amount: 100,
    });

    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: [...HISTORY, entry(onEdge)],
    };

    expect(computeFeature('f.out_count_10m', context)).toBe(1);
  });

  it('does not count an event just outside the window', () => {
    const outside = event({
      type: 'BILL_PAY',
      seq: 5,
      ts: '2026-12-10T23:09:59+06:00',
      customer: CUSTOMER,
      account_id: 'A-113',
      amount: 100,
    });

    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: [...HISTORY, entry(outside)],
    };

    expect(computeFeature('f.out_count_10m', context)).toBe(0);
  });
});

describe('a feature is missing when the current event has no key (Rule Language §1.6 item 3)', () => {
  it('reads f.out_count_10m as missing for an event with no account', () => {
    const login = event({
      type: 'LOGIN',
      seq: 8,
      ts: '2026-12-10T23:20:00+06:00',
      customer: CUSTOMER,
      device_id: 'D-ff02',
      success: true,
    });

    const context = {
      current: login,
      now: Date.parse(login.ts),
      history: HISTORY,
    };

    // The login has no account_id, so the feature has no key to share.
    expect(computeFeature('f.out_count_10m', context)).toBeUndefined();
  });

  it('does not count a past event with no key of its own', () => {
    const keyless = event({
      type: 'BILL_PAY',
      seq: 5,
      ts: '2026-12-10T23:15:00+06:00',
      customer: CUSTOMER,
      amount: 100,
    });

    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: [...HISTORY, entry(keyless)],
    };

    expect(computeFeature('f.out_count_10m', context)).toBe(0);
  });
});

describe('a feature counts only the events of its own key (Rule Language §1.6 item 3)', () => {
  it('ignores another account’s outgoing payments', () => {
    const otherAccount = event({
      type: 'BILL_PAY',
      seq: 5,
      ts: '2026-12-10T23:15:00+06:00',
      customer: CUSTOMER,
      account_id: 'A-999',
      amount: 100,
    });

    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: [...HISTORY, entry(otherAccount)],
    };

    expect(computeFeature('f.out_count_10m', context)).toBe(0);
  });
});

describe('the {N} families only expand over the windows the table defines', () => {
  it('reads f.out_count_45m as missing', () => {
    expect(computeFeature('f.out_count_45m', CONTEXT)).toBeUndefined();
  });

  it('reads f.failed_logins_10m as missing', () => {
    expect(computeFeature('f.failed_logins_10m', CONTEXT)).toBeUndefined();
  });

  it('reads f.out_sum_45m as missing', () => {
    expect(computeFeature('f.out_sum_45m', CONTEXT)).toBeUndefined();
  });
});

describe('counts of distinct values (Rule Language §2)', () => {
  it('reads f.devices_60m as the number of devices seen', () => {
    const otherDevice = event({
      type: 'LOGIN',
      seq: 5,
      ts: '2026-12-10T23:10:00+06:00',
      customer: CUSTOMER,
      device_id: 'D-aa01',
      success: true,
    });

    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: [...HISTORY, entry(otherDevice)],
    };

    expect(computeFeature('f.devices_60m', context)).toBe(2);
  });
});

describe('sums (Rule Language §2)', () => {
  it('reads f.out_sum_30m_inc as the sum including the current event', () => {
    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: HISTORY,
    };

    // Only the current transfer counts: 15000.
    expect(computeFeature('f.out_sum_30m_inc', context)).toBe(15000);
  });
});

describe('the built-in facts (Rule Language §2)', () => {
  it('reads txn.hour by the Dhaka clock', () => {
    expect(dhakaHour(TRANSFER)).toBe(23);
  });

  it('reads txn.geo_is_home as false when the geo is not the home geo', () => {
    expect(geoIsHome(TRANSFER)).toBe(false);
  });

  it('reads txn.amount_pct_of_monthly_avg as floor(amount x 100 / avg)', () => {
    // floor(15000 x 100 / 30000) = 50
    expect(amountPctOfMonthlyAvg(TRANSFER)).toBe(50);
  });

  it('reads counterparty.first_seen_days as missing when first_seen is null', () => {
    expect(counterpartyFirstSeenDays(TRANSFER)).toBeUndefined();
  });

  it('reads the built-in facts as missing on the events the table says', () => {
    expect(dhakaHour(FAILED_LOGIN_1)).toBeUndefined();
    expect(geoIsHome(FAILED_LOGIN_1)).toBeUndefined();
    expect(counterpartyIsNew(FAILED_LOGIN_1)).toBeUndefined();
  });
});

describe('event fields (Rule Language §2)', () => {
  it('reads a nested field', () => {
    expect(readEventField(TRANSFER, 'event.counterparty.name')).toBe('Rakib Traders');
  });

  it('reads a field the event does not have as missing', () => {
    expect(readEventField(TRANSFER, 'event.agent_id')).toBeUndefined();
  });

  it('reads a null field as null, not as missing', () => {
    expect(readEventField(TRANSFER, 'event.counterparty.first_seen')).toBeNull();
  });
});

describe('minutes since are whole minutes, rounded down (Rule Language §1.6 item 4)', () => {
  it('rounds down', () => {
    const swap = event({
      type: 'SIM_SWAP',
      seq: 4,
      ts: '2026-12-10T23:05:30+06:00',
      customer: CUSTOMER,
    });

    const later = event({
      type: 'TRANSFER',
      seq: 6,
      ts: '2026-12-10T23:20:00+06:00',
      customer: CUSTOMER,
      account_id: 'A-113',
      amount: 100,
    });

    const context = {
      current: later,
      now: Date.parse(later.ts),
      history: [entry(swap)],
    };

    // 14 minutes and 30 seconds, rounded down to 14.
    expect(computeFeature('f.mins_since_sim_swap', context)).toBe(14);
  });
});

describe('the event types that count', () => {
  const types: EventType[] = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

  it('counts each outgoing kind', () => {
    for (const type of types) {
      const outgoing = event({
        type,
        seq: 5,
        ts: '2026-12-10T23:15:00+06:00',
        customer: CUSTOMER,
        account_id: 'A-113',
        amount: 100,
      });

      const context = {
        current: TRANSFER,
        now: Date.parse(TRANSFER.ts),
        history: [...HISTORY, entry(outgoing)],
      };

      expect(computeFeature('f.out_count_10m', context)).toBe(1);
    }
  });

  it('does not count a login', () => {
    const context = {
      current: TRANSFER,
      now: Date.parse(TRANSFER.ts),
      history: HISTORY,
    };

    // Two failed logins happened, but they are not outgoing payments.
    expect(computeFeature('f.out_count_10m', context)).toBe(0);
  });
});
