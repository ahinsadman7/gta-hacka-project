/**
 * The built-in facts a rule can read (Rule Language §2, "Built-in facts").
 *
 * These are not features: they are read straight off the current event and
 * the ledger. Each one is missing on the events the table says it is missing
 * on.
 */

import type { Event } from '../domain/types.js';
import { isMoneyOut } from '../domain/classification.js';

/** The offset of the Dhaka clock from UTC, in minutes. */
export const DHAKA_OFFSET_MINUTES = 6 * 60;

/**
 * The hour the Dhaka clock showed when the event happened, 0-23.
 *
 * Money-out events only.
 */
export function dhakaHour(event: Event): number | undefined {
  if (!isMoneyOut(event.type)) return undefined;
  const ms = Date.parse(event.ts);
  if (Number.isNaN(ms)) return undefined;
  const shifted = new Date(ms + DHAKA_OFFSET_MINUTES * 60_000);
  return shifted.getUTCHours();
}

/**
 * Whether the event's geo is exactly the customer's home geo.
 *
 * Money-out events that carry a geo; missing on the others.
 */
export function geoIsHome(event: Event): boolean | undefined {
  if (!isMoneyOut(event.type)) return undefined;
  if (event.geo === undefined) return undefined;
  const home = event.customer?.home_geo;
  if (home === undefined) return undefined;
  return event.geo === home;
}

/**
 * The amount as a percentage of the customer's average monthly outgoing.
 *
 * floor(amount x 100 / max(1, avg_monthly_out)). Money-out events only.
 */
export function amountPctOfMonthlyAvg(event: Event): number | undefined {
  if (!isMoneyOut(event.type)) return undefined;
  if (event.amount === undefined) return undefined;
  const avg = event.customer?.avg_monthly_out;
  if (avg === undefined) return undefined;
  return Math.floor((event.amount * 100) / Math.max(1, avg));
}

/**
 * Whether this is a transfer to a payee the customer has never paid before.
 *
 * TRANSFER only.
 */
export function counterpartyIsNew(event: Event): boolean | undefined {
  if (event.type !== 'TRANSFER') return undefined;
  const firstSeen = event.counterparty?.first_seen;
  if (firstSeen === undefined) return undefined;
  return firstSeen === null;
}

/**
 * How many days ago, on a Dhaka calendar, the customer first paid this payee.
 *
 * Missing if first_seen is null. TRANSFER only.
 */
export function counterpartyFirstSeenDays(event: Event): number | undefined {
  if (event.type !== 'TRANSFER') return undefined;
  const firstSeen = event.counterparty?.first_seen;
  if (firstSeen === undefined || firstSeen === null) return undefined;

  const then = Date.parse(firstSeen);
  const now = Date.parse(event.ts);
  if (Number.isNaN(then) || Number.isNaN(now)) return undefined;

  // Whole days between the two Dhaka calendar days.
  const dayMs = 24 * 60 * 60 * 1000;
  const thenDay = Math.floor((then + DHAKA_OFFSET_MINUTES * 60_000) / dayMs);
  const nowDay = Math.floor((now + DHAKA_OFFSET_MINUTES * 60_000) / dayMs);
  return nowDay - thenDay;
}

/**
 * Whether the analysts have confirmed this payee as a fraudster.
 *
 * TRANSFER only.
 */
export function counterpartyConfirmedFraud(
  event: Event,
  confirmed: ReadonlySet<string>,
): boolean | undefined {
  if (event.type !== 'TRANSFER') return undefined;
  const payee = event.counterparty?.account_id;
  if (payee === undefined) return undefined;
  return confirmed.has(payee);
}

/**
 * Full minutes since this customer last added this payee as a beneficiary.
 *
 * Missing if never. TRANSFER only. `lastAdd` maps the customer to the
 * epoch milliseconds of the most recent BENEFICIARY_ADD for that payee.
 */
export function counterpartyMinsSinceBeneficiaryAdd(
  event: Event,
  lastAdd: ReadonlyMap<string, number>,
): number | undefined {
  if (event.type !== 'TRANSFER') return undefined;
  const payee = event.counterparty?.account_id;
  if (payee === undefined) return undefined;

  const customerId = event.customer?.id;
  if (customerId === undefined) return undefined;

  const at = lastAdd.get(`${customerId}|${payee}`);
  if (at === undefined) return undefined;

  const now = Date.parse(event.ts);
  if (Number.isNaN(now)) return undefined;
  return Math.floor((now - at) / 60_000);
}
