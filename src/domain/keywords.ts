/**
 * The keyword table (Rule Language §2).
 *
 * A rule can only read a keyword that appears here. Anything else counts as
 * missing (Rule Language §1.4, §1.6 item 5). The table is the single source
 * of truth for:
 *   - which fact names are legal in a compiled rule;
 *   - which facts a ruleset actually reads (this decides what goes into the
 *     `facts` object of a response — Problem Statement §8.2).
 */

import type { EventType } from './types.js';

// ---------------------------------------------------------------------------
// Event types
// ---------------------------------------------------------------------------

export const KEYWORD_EVENT_TYPES: readonly EventType[] = [
  'LOGIN',
  'DEVICE_CHANGE',
  'SIM_SWAP',
  'PASSWORD_RESET',
  'BENEFICIARY_ADD',
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
  'SALARY_CREDIT',
  'REMITTANCE_IN',
  'ANALYST_VERDICT',
  'RULES_UPDATE',
  'SESSION_END',
  'SESSION_START',
];

// ---------------------------------------------------------------------------
// Event fields: event.<path>
// ---------------------------------------------------------------------------

export const EVENT_FIELD_KEYWORDS = [
  'event.type',
  'event.amount',
  'event.account_id',
  'event.customer.id',
  'event.customer.segment',
  'event.customer.age_band',
  'event.customer.account_age_days',
  'event.customer.last_active_days',
  'event.customer.avg_monthly_out',
  'event.customer.home_geo',
  'event.geo',
  'event.device_id',
  'event.rail',
  'event.memo',
  'event.counterparty.account_id',
  'event.counterparty.bank',
  'event.counterparty.name',
  'event.counterparty.first_seen',
  'event.agent_id',
  'event.card_id',
  'event.merchant.id',
  'event.merchant.category',
  'event.merchant.country',
  'event.entry_mode',
  'event.biller_category',
  'event.source',
  'event.source_country',
  'event.success',
  'event.old_device_id',
  'event.new_device_id',
  'event.method',
  'event.beneficiary.account_id',
  'event.beneficiary.bank',
  'event.beneficiary.name',
  'event.ref_seq',
  'event.verdict',
] as const;

// ---------------------------------------------------------------------------
// Built-in facts (Rule Language §1.5)
// ---------------------------------------------------------------------------

export const BUILTIN_FACT_KEYWORDS = [
  'account.balance',
  'txn.hour',
  'txn.geo_is_home',
  'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new',
  'counterparty.first_seen_days',
  'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
] as const;

// ---------------------------------------------------------------------------
// Features (Rule Language §1.6, keyword table)
// ---------------------------------------------------------------------------

/**
 * Feature keywords with a fixed window, in the order the table lists them.
 *
 * The `{N}` families expand only over the windows the table defines:
 *   f.out_count_{N}m        N = 10, 15, 20, 25, 30
 *   f.out_sum_{N}m          N = 15, 30, 60, 90
 *   f.failed_logins_{N}m    N = 20, 30, 45, 60
 */
export const FEATURE_KEYWORDS = [
  'f.agents_90m',
  'f.bills_20m',
  'f.card_30m',
  'f.card_cnt_5m',
  'f.card_count_10m',
  'f.card_max_120m',
  'f.card_max_30m',
  'f.card_txn_15m',
  'f.cash_count_60m',
  'f.cash_max_45m',
  'f.cashouts_10m',
  'f.cp_senders_30m',
  'f.cust_amt_60m',
  'f.dev_big_60m',
  'f.dev_fail_30m',
  'f.dev_people_60m',
  'f.devices_60m',
  'f.failed_25m',
  'f.last_memo',
  'f.last_out_memo',
  'f.last_reset_method',
  'f.mins_since_device_change',
  'f.mins_since_fail',
  'f.mins_since_login',
  'f.mins_since_out',
  'f.mins_since_reset',
  'f.mins_since_sim_swap',
  'f.new_device',
  'f.out_cnt_60m',
  'f.out_new_sum_90m',
  'f.out_sum_30m_inc',
  'f.payers_60m',
  'f.senders_15m',
  'f.senders_to_cp_60m',
  'f.small_card_10m',
  'f.tr_max_60m',
] as const;

export const OUT_COUNT_WINDOWS = [10, 15, 20, 25, 30] as const;
export const OUT_SUM_WINDOWS = [15, 30, 60, 90] as const;
export const FAILED_LOGIN_WINDOWS = [20, 30, 45, 60] as const;

export type FeatureKeyword = (typeof FEATURE_KEYWORDS)[number];

/** Every legal feature keyword, including the expanded `{N}` families. */
export function allFeatureKeywords(): string[] {
  const keywords: string[] = [...FEATURE_KEYWORDS];
  for (const n of OUT_COUNT_WINDOWS) keywords.push(`f.out_count_${n}m`);
  for (const n of OUT_SUM_WINDOWS) keywords.push(`f.out_sum_${n}m`);
  for (const n of FAILED_LOGIN_WINDOWS) keywords.push(`f.failed_logins_${n}m`);
  return keywords;
}

// ---------------------------------------------------------------------------
// The complete keyword set
// ---------------------------------------------------------------------------

export const ALL_KEYWORDS: ReadonlySet<string> = new Set<string>([
  ...KEYWORD_EVENT_TYPES,
  ...EVENT_FIELD_KEYWORDS,
  ...BUILTIN_FACT_KEYWORDS,
  ...FEATURE_KEYWORDS,
  ...allFeatureKeywords(),
]);

export function isKnownKeyword(keyword: string): boolean {
  return ALL_KEYWORDS.has(keyword);
}

/** True for `event.*` keywords. */
export function isEventField(keyword: string): boolean {
  return keyword.startsWith('event.');
}

/** True for `f.*` feature keywords. */
export function isFeature(keyword: string): boolean {
  return keyword.startsWith('f.');
}
