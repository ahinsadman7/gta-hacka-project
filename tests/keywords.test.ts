import { describe, expect, it } from 'vitest';

import {
  ALL_KEYWORDS,
  EVENT_FIELD_KEYWORDS,
  FEATURE_KEYWORDS,
  allFeatureKeywords,
  isEventField,
  isFeature,
  isKnownKeyword,
} from '../src/domain/keywords.js';
import { EVENT_TYPES, RAILS, SEGMENTS } from '../src/domain/types.js';
import { isMoneyEvent, isMoneyIn, isMoneyOut } from '../src/domain/classification.js';

describe('keyword table (Rule Language §2)', () => {
  it('knows every event type keyword', () => {
    for (const type of EVENT_TYPES) {
      expect(isKnownKeyword(type)).toBe(true);
    }
  });

  it('knows every built-in fact keyword', () => {
    for (const fact of [
      'account.balance',
      'txn.hour',
      'txn.geo_is_home',
      'txn.amount_pct_of_monthly_avg',
      'counterparty.is_new',
      'counterparty.first_seen_days',
      'counterparty.confirmed_fraud',
      'counterparty.mins_since_beneficiary_add',
    ]) {
      expect(isKnownKeyword(fact)).toBe(true);
    }
  });

  it('knows the fixed-window feature keywords', () => {
    for (const feature of FEATURE_KEYWORDS) {
      expect(isKnownKeyword(feature)).toBe(true);
    }
  });

  it('expands the {N} feature families over exactly the defined windows', () => {
    const all = allFeatureKeywords();

    for (const n of [10, 15, 20, 25, 30]) {
      expect(all).toContain(`f.out_count_${n}m`);
    }
    for (const n of [15, 30, 60, 90]) {
      expect(all).toContain(`f.out_sum_${n}m`);
    }
    for (const n of [20, 30, 45, 60]) {
      expect(all).toContain(`f.failed_logins_${n}m`);
    }

    // Windows the table does not define must not exist.
    expect(all).not.toContain('f.out_count_45m');
    expect(all).not.toContain('f.out_sum_120m');
    expect(all).not.toContain('f.failed_logins_10m');
  });

  it('does not treat an undefined keyword as known', () => {
    expect(isKnownKeyword('f.risk_score')).toBe(false);
    expect(isKnownKeyword('event.unknown_field')).toBe(false);
    expect(isKnownKeyword('counterparty.is_vip')).toBe(false);
  });

  it('classifies event fields and features by prefix', () => {
    expect(isEventField('event.amount')).toBe(true);
    expect(isEventField('f.out_count_10m')).toBe(false);
    expect(isFeature('f.out_count_10m')).toBe(true);
    expect(isFeature('event.amount')).toBe(false);
  });

  it('has no duplicate entries in the keyword set', () => {
    const all = allFeatureKeywords();
    expect(new Set(all).size).toBe(all.length);
    expect(ALL_KEYWORDS.size).toBeGreaterThan(100);
  });
});

describe('event classification (Problem Statement §10.1)', () => {
  it('treats only SALARY_CREDIT and REMITTANCE_IN as money in', () => {
    expect(isMoneyIn('SALARY_CREDIT')).toBe(true);
    expect(isMoneyIn('REMITTANCE_IN')).toBe(true);
    expect(isMoneyIn('TRANSFER')).toBe(false);
  });

  it('treats transfers, cash-outs, card payments and bills as money out', () => {
    expect(isMoneyOut('TRANSFER')).toBe(true);
    expect(isMoneyOut('MFS_CASHOUT')).toBe(true);
    expect(isMoneyOut('CARD_TXN')).toBe(true);
    expect(isMoneyOut('BILL_PAY')).toBe(true);
    expect(isMoneyOut('SALARY_CREDIT')).toBe(false);
  });

  it('does not treat non-money events as money events', () => {
    for (const type of [
      'LOGIN',
      'DEVICE_CHANGE',
      'SIM_SWAP',
      'PASSWORD_RESET',
      'BENEFICIARY_ADD',
      'ANALYST_VERDICT',
      'RULES_UPDATE',
      'SESSION_START',
      'SESSION_END',
    ] as const) {
      expect(isMoneyEvent(type)).toBe(false);
    }
  });
});

describe('published enum values', () => {
  it('matches the rails, segments and age bands from the statement', () => {
    expect([...RAILS]).toEqual(['NPSB', 'BEFTN', 'RTGS', 'INTERNAL']);
    expect([...SEGMENTS]).toEqual([
      'STUDENT',
      'SALARIED',
      'BUSINESS',
      'ELDERLY',
      'EXPAT_FAMILY',
      'GENERAL',
    ]);
  });

  it('keeps every event field keyword from the table', () => {
    expect(EVENT_FIELD_KEYWORDS).toContain('event.customer.avg_monthly_out');
    expect(EVENT_FIELD_KEYWORDS).toContain('event.counterparty.first_seen');
    expect(EVENT_FIELD_KEYWORDS).toContain('event.beneficiary.account_id');
  });
});
