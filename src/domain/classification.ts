/**
 * Event classification (Problem Statement §10.1).
 *
 * Only SALARY_CREDIT and REMITTANCE_IN bring money in. Every other event type
 * that carries an amount takes money out. These helpers decide which pipeline
 * an event takes.
 */

import type { Event, EventType } from './types.js';

/** Event types that credit an account (Problem Statement §10.1). */
export const MONEY_IN_TYPES: readonly EventType[] = ['SALARY_CREDIT', 'REMITTANCE_IN'];

/**
 * Event types that carry an amount and debit an account.
 *
 * ANALYST_VERDICT and SESSION_* carry no amount of their own.
 */
export const MONEY_OUT_TYPES: readonly EventType[] = [
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
];

export function isMoneyIn(type: EventType): boolean {
  return MONEY_IN_TYPES.includes(type);
}

export function isMoneyOut(type: EventType): boolean {
  return MONEY_OUT_TYPES.includes(type);
}

/**
 * True when the event moves money and therefore goes through the decision
 * pipeline (Problem Statement §10.2).
 */
export function isMoneyEvent(type: EventType): boolean {
  return isMoneyIn(type) || isMoneyOut(type);
}

/** True when the event reaches the rule engine (step 4 of the pipeline). */
export function reachesRuleEngine(type: EventType): boolean {
  return isMoneyEvent(type);
}

/**
 * The account the money moves for a money event.
 *
 * Money in and money out both act on the event's own `account_id`.
 */
export function moneyAccountId(event: Event): string | undefined {
  return event.account_id;
}
