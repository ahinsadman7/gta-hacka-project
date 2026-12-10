/**
 * The feature engine (Rule Language §1.6).
 *
 * A feature is a value computed from the night's history: a count, a sum, or
 * "minutes since". The rules for computing one are fixed (Rule Language §1.6):
 *
 *   1. History is every valid, non-duplicate event already processed in this
 *      night, in seq order, whatever decision it got.
 *   2. A feature sees everything that already happened tonight, including
 *      events from before a RULES_UPDATE whose rule first reads it.
 *   3. A past event counts only if it has the same value as the current event
 *      at the feature's key. If the current event has no value there, the
 *      feature is missing.
 *   4. "In the W minutes before this event (both ends of the window
 *      included)" means its ts lies in [t - W, t].
 *   5. A rule that mentions something the table does not define reads a
 *      missing fact. Nothing is computed that the table does not define.
 *   6. Features are only computed for events that reach the rule engine.
 *
 * Every feature here comes from the keyword table. A keyword that is not in
 * the table reads as missing, never as a computed guess.
 */

import type { Event, EventType } from '../domain/types.js';
import type { HistoryEntry } from '../session/session.js';

/** The four kinds of outgoing payment, always named together. */
export const OUTGOING_TYPES: readonly EventType[] = [
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
];

const MINUTE_MS = 60_000;

/**
 * The value of a feature, or undefined when the feature is missing.
 *
 * "Missing" is not zero: a count with nothing in it is zero, but a feature
 * whose key the current event does not carry is missing.
 */
export type FeatureValue = number | string | boolean | null | undefined;

/** What a feature is computed over. */
type KeyKind = 'account' | 'customer' | 'card' | 'device' | 'payee';

interface FeatureContext {
  /** The event the features are computed for. */
  current: Event;
  /** Epoch milliseconds of the current event's ts. */
  now: number;
  /** The night so far, in seq order. */
  history: readonly HistoryEntry[];
}

/** The key value of an event for a feature's key. */
function keyOf(event: Event, kind: KeyKind): string | undefined {
  switch (kind) {
    case 'account':
      return event.account_id;
    case 'customer':
      return event.customer?.id;
    case 'card':
      return event.card_id;
    case 'device':
      return event.device_id;
    case 'payee':
      return event.counterparty?.account_id;
  }
}

/**
 * The past events that count for a feature.
 *
 * A past event counts when it is in the window, when it has the same value
 * at the feature's key as the current event, and when it passes the feature's
 * filter on the event type.
 *
 * The current event is included only when the feature says so.
 *
 * Returns undefined when the current event has no value at the feature's
 * key: "If the current event has no value there, the feature is missing."
 */
function windowEntries(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  includeCurrent: boolean,
): HistoryEntry[] | undefined {
  const key = keyOf(context.current, kind);
  // "If the current event has no value there, the feature is missing."
  if (key === undefined) return undefined;

  const from = context.now - minutes * MINUTE_MS;
  const entries: HistoryEntry[] = [];

  for (const entry of context.history) {
    // "In the W minutes before this event (both ends included)".
    if (entry.tsMs < from || entry.tsMs > context.now) continue;
    if (!types.includes(entry.event.type)) continue;

    // "A past event with no value there never counts."
    const entryKey = keyOf(entry.event, kind);
    if (entryKey === undefined || entryKey !== key) continue;

    entries.push(entry);
  }

  if (includeCurrent) {
    const currentType = context.current.type;
    if (types.includes(currentType)) {
      const currentKey = keyOf(context.current, kind);
      if (currentKey !== undefined && currentKey === key) {
        entries.push({
          event: context.current,
          seq: context.current.seq,
          tsMs: context.now,
          account_id: context.current.account_id,
          customer_id: context.current.customer?.id,
        });
      }
    }
  }

  return entries;
}

/** The number of entries that count. */
function count(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  includeCurrent = false,
): number | undefined {
  return windowEntries(context, kind, minutes, types, includeCurrent)?.length;
}

/** The sum of event.amount over the entries that count. */
function sum(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  includeCurrent = false,
): number | undefined {
  const entries = windowEntries(context, kind, minutes, types, includeCurrent);
  if (entries === undefined) return undefined;

  let total = 0;
  for (const entry of entries) {
    const amount = entry.event.amount;
    if (amount === undefined) continue;
    total += amount;
  }
  return total;
}

/** The largest event.amount over the entries that count. */
function max(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  includeCurrent = false,
): number | undefined {
  const entries = windowEntries(context, kind, minutes, types, includeCurrent);
  if (entries === undefined) return undefined;

  let largest: number | undefined;
  for (const entry of entries) {
    const amount = entry.event.amount;
    if (amount === undefined) continue;
    if (largest === undefined || amount > largest) largest = amount;
  }
  return largest;
}

/** The number of different values of a field over the entries that count. */
function distinct(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  field: 'account_id' | 'agent_id' | 'device_id' | 'customer_id',
  includeCurrent = false,
): number | undefined {
  const entries = windowEntries(context, kind, minutes, types, includeCurrent);
  if (entries === undefined) return undefined;

  const seen = new Set<string>();
  for (const entry of entries) {
    let value: string | undefined;
    switch (field) {
      case 'account_id':
        value = entry.event.account_id;
        break;
      case 'agent_id':
        value = entry.event.agent_id;
        break;
      case 'device_id':
        value = entry.event.device_id;
        break;
      case 'customer_id':
        value = entry.event.customer?.id;
        break;
    }
    if (value !== undefined) seen.add(value);
  }
  return seen.size;
}

/**
 * Whole minutes, rounded down, from the latest earlier event of a kind to
 * this event.
 *
 * Missing if there is none.
 */
function minsSince(
  context: FeatureContext,
  kind: KeyKind,
  types: readonly EventType[],
  filter?: (event: Event) => boolean,
): number | undefined {
  const key = keyOf(context.current, kind);
  if (key === undefined) return undefined;

  let latest: number | undefined;
  for (const entry of context.history) {
    if (!types.includes(entry.event.type)) continue;
    if (filter && !filter(entry.event)) continue;

    const entryKey = keyOf(entry.event, kind);
    if (entryKey === undefined || entryKey !== key) continue;
    if (entry.tsMs > context.now) continue;

    if (latest === undefined || entry.tsMs > latest) latest = entry.tsMs;
  }

  if (latest === undefined) return undefined;
  return Math.floor((context.now - latest) / MINUTE_MS);
}

/** The memo of the latest earlier event among the ones that count. */
function latestMemo(
  context: FeatureContext,
  kind: KeyKind,
  types: readonly EventType[],
): string | undefined {
  const key = keyOf(context.current, kind);
  if (key === undefined) return undefined;

  let latest: HistoryEntry | undefined;
  for (const entry of context.history) {
    if (!types.includes(entry.event.type)) continue;
    const entryKey = keyOf(entry.event, kind);
    if (entryKey === undefined || entryKey !== key) continue;
    if (entry.tsMs > context.now) continue;

    if (latest === undefined || entry.tsMs > latest.tsMs) latest = entry;
  }

  if (latest === undefined) return undefined;
  const memo = latest.event.memo;
  if (memo === undefined || memo === null) return undefined;
  return memo;
}

/** The event.method of the latest earlier password reset. */
function latestResetMethod(context: FeatureContext): string | undefined {
  const key = keyOf(context.current, 'customer');
  if (key === undefined) return undefined;

  let latest: HistoryEntry | undefined;
  for (const entry of context.history) {
    if (entry.event.type !== 'PASSWORD_RESET') continue;
    const entryKey = keyOf(entry.event, 'customer');
    if (entryKey === undefined || entryKey !== key) continue;
    if (entry.tsMs > context.now) continue;

    if (latest === undefined || entry.tsMs > latest.tsMs) latest = entry;
  }

  if (latest === undefined) return undefined;
  return latest.event.method;
}

/** The event.new_device_id of the latest earlier device change. */
function latestNewDevice(context: FeatureContext): string | undefined {
  const key = keyOf(context.current, 'customer');
  if (key === undefined) return undefined;

  let latest: HistoryEntry | undefined;
  for (const entry of context.history) {
    if (entry.event.type !== 'DEVICE_CHANGE') continue;
    const entryKey = keyOf(entry.event, 'customer');
    if (entryKey === undefined || entryKey !== key) continue;
    if (entry.tsMs > context.now) continue;

    if (latest === undefined || entry.tsMs > latest.tsMs) latest = entry;
  }

  if (latest === undefined) return undefined;
  return latest.event.new_device_id;
}

/**
 * The number of earlier logins that failed, for the same key.
 *
 * A failed login is one whose event.success is false.
 */
function countFailedLogins(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
): number | undefined {
  const entries = windowEntries(context, kind, minutes, ['LOGIN'], false);
  if (entries === undefined) return undefined;

  let total = 0;
  for (const entry of entries) {
    if (entry.event.success !== false) continue;
    total += 1;
  }
  return total;
}

/**
 * The number of entries that count, with an extra filter on the amount.
 */
function countWithAmount(
  context: FeatureContext,
  kind: KeyKind,
  minutes: number,
  types: readonly EventType[],
  predicate: (amount: number) => boolean,
  includeCurrent = false,
): number | undefined {
  const entries = windowEntries(context, kind, minutes, types, includeCurrent);
  if (entries === undefined) return undefined;

  let total = 0;
  for (const entry of entries) {
    const amount = entry.event.amount;
    if (amount === undefined) continue;
    if (!predicate(amount)) continue;
    total += 1;
  }
  return total;
}

/** The windows the table defines for each {N} family. */
export const OUT_COUNT_WINDOWS = [10, 15, 20, 25, 30] as const;
export const OUT_SUM_WINDOWS = [15, 30, 60, 90] as const;
export const FAILED_LOGIN_WINDOWS = [20, 30, 45, 60] as const;

/** The keyword of a feature, without its window, for the {N} families. */
function familyBase(keyword: string): string | undefined {
  const match = keyword.match(/^f\.(out_count|out_sum|failed_logins)_(\d+)m$/);
  if (!match) return undefined;
  return match[1];
}

/**
 * Compute one feature.
 *
 * Returns undefined when the feature is missing.
 */
export function computeFeature(keyword: string, context: FeatureContext): FeatureValue {
  const { current } = context;

  // --- the {N} families ----------------------------------------------------

  const family = familyBase(keyword);
  if (family === 'out_count') {
    const window = Number(keyword.match(/_(\d+)m$/)?.[1]);
    if (!OUT_COUNT_WINDOWS.includes(window as (typeof OUT_COUNT_WINDOWS)[number])) {
      return undefined;
    }
    return count(context, 'account', window, OUTGOING_TYPES);
  }

  if (family === 'out_sum') {
    const window = Number(keyword.match(/_(\d+)m$/)?.[1]);
    if (!OUT_SUM_WINDOWS.includes(window as (typeof OUT_SUM_WINDOWS)[number])) {
      return undefined;
    }
    return sum(context, 'account', window, OUTGOING_TYPES);
  }

  if (family === 'failed_logins') {
    const window = Number(keyword.match(/_(\d+)m$/)?.[1]);
    if (!FAILED_LOGIN_WINDOWS.includes(window as (typeof FAILED_LOGIN_WINDOWS)[number])) {
      return undefined;
    }
    return countFailedLogins(context, 'customer', window);
  }

  // --- the fixed keywords --------------------------------------------------

  switch (keyword) {
    // f.agents_90m: different event.agent_id among earlier MFS cash-outs of
    // the same account. The current event also counts if it qualifies.
    case 'f.agents_90m':
      return distinct(context, 'account', 90, ['MFS_CASHOUT'], 'agent_id', true);

    // f.bills_20m: earlier bill payments of the same account.
    case 'f.bills_20m':
      return count(context, 'account', 20, ['BILL_PAY']);

    // f.card_30m, f.card_cnt_5m, f.card_count_10m, f.card_txn_15m: earlier
    // card payments of the same card.
    case 'f.card_30m':
      return count(context, 'card', 30, ['CARD_TXN']);
    case 'f.card_cnt_5m':
      return count(context, 'card', 5, ['CARD_TXN']);
    case 'f.card_count_10m':
      return count(context, 'card', 10, ['CARD_TXN']);
    case 'f.card_txn_15m':
      return count(context, 'card', 15, ['CARD_TXN']);

    // f.card_max_120m, f.card_max_30m: the largest amount among the earlier
    // card payments of the same card.
    case 'f.card_max_120m':
      return max(context, 'card', 120, ['CARD_TXN'], true);
    case 'f.card_max_30m':
      return max(context, 'card', 30, ['CARD_TXN']);

    // f.cash_count_60m: earlier MFS cash-outs of the same customer.
    case 'f.cash_count_60m':
      return count(context, 'customer', 60, ['MFS_CASHOUT']);

    // f.cash_max_45m: the largest amount among the earlier MFS cash-outs of
    // the same account.
    case 'f.cash_max_45m':
      return max(context, 'account', 45, ['MFS_CASHOUT']);

    // f.cashouts_10m: earlier MFS cash-outs of the same account.
    case 'f.cashouts_10m':
      return count(context, 'account', 10, ['MFS_CASHOUT']);

    // f.cp_senders_30m: different event.account_id among earlier transfers
    // of the same payee account. The current event also counts.
    case 'f.cp_senders_30m':
      return distinct(context, 'payee', 30, ['TRANSFER'], 'account_id', true);

    // f.cust_amt_60m: the sum of the amounts of earlier transfers or logins
    // of the same customer.
    case 'f.cust_amt_60m':
      return sum(context, 'customer', 60, ['TRANSFER', 'LOGIN']);

    // f.dev_big_60m: earlier transfers or cash-outs of the same device whose
    // amount is at least 10000.
    case 'f.dev_big_60m':
      return countWithAmount(
        context,
        'device',
        60,
        ['TRANSFER', 'MFS_CASHOUT'],
        (amount) => amount >= 10000,
      );

    // f.dev_fail_30m: earlier failed logins on the same device.
    case 'f.dev_fail_30m':
      return countFailedLogins(context, 'device', 30);

    // f.dev_people_60m: different event.customer.id among earlier logins or
    // transfers of the same device.
    case 'f.dev_people_60m':
      return distinct(context, 'device', 60, ['LOGIN', 'TRANSFER'], 'customer_id');

    // f.devices_60m: different event.device_id among earlier logins of the
    // same customer.
    case 'f.devices_60m':
      return distinct(context, 'customer', 60, ['LOGIN'], 'device_id');

    // f.failed_25m: earlier failed logins of the same customer.
    case 'f.failed_25m':
      return countFailedLogins(context, 'customer', 25);

    // f.last_memo: the memo of the latest earlier transfer of the account.
    case 'f.last_memo':
      return latestMemo(context, 'account', ['TRANSFER']);

    // f.last_out_memo: the memo of the latest earlier transfer or cash-out.
    case 'f.last_out_memo':
      return latestMemo(context, 'account', ['TRANSFER', 'MFS_CASHOUT']);

    // f.last_reset_method: the method of the latest earlier password reset.
    case 'f.last_reset_method':
      return latestResetMethod(context);

    // f.mins_since_device_change: minutes since the latest earlier device
    // change of the same customer.
    case 'f.mins_since_device_change':
      return minsSince(context, 'customer', ['DEVICE_CHANGE']);

    // f.mins_since_fail: minutes since the latest earlier failed login.
    case 'f.mins_since_fail':
      return minsSince(context, 'customer', ['LOGIN'], (event) => event.success === false);

    // f.mins_since_login: minutes since the latest earlier successful login.
    case 'f.mins_since_login':
      return minsSince(context, 'customer', ['LOGIN'], (event) => event.success === true);

    // f.mins_since_out: minutes since the latest earlier outgoing payment.
    case 'f.mins_since_out':
      return minsSince(context, 'account', OUTGOING_TYPES);

    // f.mins_since_reset: minutes since the latest earlier password reset.
    case 'f.mins_since_reset':
      return minsSince(context, 'customer', ['PASSWORD_RESET']);

    // f.mins_since_sim_swap: minutes since the latest earlier SIM swap.
    case 'f.mins_since_sim_swap':
      return minsSince(context, 'customer', ['SIM_SWAP']);

    // f.new_device: the new_device_id of the latest earlier device change.
    case 'f.new_device':
      return latestNewDevice(context);

    // f.out_cnt_60m: earlier outgoing payments of the same account.
    case 'f.out_cnt_60m':
      return count(context, 'account', 60, OUTGOING_TYPES);

    // f.out_new_sum_90m: the sum of the amounts of earlier transfers of the
    // same account to a payee that is new.
    case 'f.out_new_sum_90m': {
      const key = keyOf(current, 'account');
      if (key === undefined) return undefined;
      const from = context.now - 90 * MINUTE_MS;

      let total = 0;
      for (const entry of context.history) {
        if (entry.event.type !== 'TRANSFER') continue;
        if (entry.tsMs < from || entry.tsMs > context.now) continue;
        const entryKey = keyOf(entry.event, 'account');
        if (entryKey === undefined || entryKey !== key) continue;

        const firstSeen = entry.event.counterparty?.first_seen;
        if (firstSeen !== undefined && firstSeen !== null) continue;

        const amount = entry.event.amount;
        if (amount === undefined) continue;
        total += amount;
      }
      return total;
    }

    // f.out_sum_30m_inc: the sum of the amounts of earlier outgoing payments
    // of the same account. The current event also counts.
    case 'f.out_sum_30m_inc':
      return sum(context, 'account', 30, OUTGOING_TYPES, true);

    // f.payers_60m: different event.account_id among earlier transfers of the
    // same payee account.
    case 'f.payers_60m':
      return distinct(context, 'payee', 60, ['TRANSFER'], 'account_id');

    // f.senders_15m: different event.account_id among earlier transfers of
    // the same payee account. The current event also counts.
    case 'f.senders_15m':
      return distinct(context, 'payee', 15, ['TRANSFER'], 'account_id', true);

    // f.senders_to_cp_60m: different event.account_id among earlier
    // transfers of the same payee account.
    case 'f.senders_to_cp_60m':
      return distinct(context, 'payee', 60, ['TRANSFER'], 'account_id');

    // f.small_card_10m: earlier card payments of the same card whose amount
    // is at most 100.
    case 'f.small_card_10m':
      return countWithAmount(context, 'card', 10, ['CARD_TXN'], (amount) => amount <= 100);

    // f.tr_max_60m: the largest amount among the earlier transfers of the
    // same account.
    case 'f.tr_max_60m':
      return max(context, 'account', 60, ['TRANSFER']);

    default:
      return undefined;
  }
}

/**
 * The features of the failed-login family that the table defines.
 *
 * The table gives f.failed_logins_{N}m for N = 20, 30, 45, 60.
 */
export function failedLoginWindows(): readonly number[] {
  return FAILED_LOGIN_WINDOWS;
}
