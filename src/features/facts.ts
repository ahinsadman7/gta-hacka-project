/**
 * Reading facts for a response (Problem Statement §8.2).
 *
 * A response that reached the rule engine carries the value of every feature
 * and every built-in fact that an enabled rule of the live ruleset reads,
 * computed for this event, with null for a missing value. It does not echo
 * event.* fields, disabled rules' facts, or features no rule reads.
 */

import type { CompiledRuleset, Condition, Event, LeafCondition } from '../domain/types.js';
import { isKnownKeyword } from '../domain/keywords.js';
import type { HistoryEntry, Session } from '../session/session.js';
import { computeFeature } from './engine.js';
import { readEventField } from './fields.js';
import {
  amountPctOfMonthlyAvg,
  counterpartyConfirmedFraud,
  counterpartyFirstSeenDays,
  counterpartyIsNew,
  counterpartyMinsSinceBeneficiaryAdd,
  dhakaHour,
  geoIsHome,
} from './builtins.js';

/** Every fact name a condition reads. */
export function factsOfCondition(condition: Condition, into: Set<string>): void {
  if ('all' in condition) {
    for (const child of condition.all) factsOfCondition(child, into);
    return;
  }
  if ('any' in condition) {
    for (const child of condition.any) factsOfCondition(child, into);
    return;
  }
  if ('not' in condition) {
    factsOfCondition(condition.not, into);
    return;
  }
  into.add(condition.fact);
}

/**
 * The fact names the enabled rules of a ruleset read.
 *
 * Only enabled rules count: "Do not echo ... disabled rules' facts"
 * (Problem Statement §8.2).
 */
export function factsReadByRuleset(ruleset: CompiledRuleset | null): Set<string> {
  const facts = new Set<string>();
  if (!ruleset) return facts;
  for (const rule of ruleset.rules) {
    factsOfCondition(rule.when, facts);
  }
  return facts;
}

/** The extra state the built-in facts need from the session. */
export interface FactContext {
  session: Session;
  event: Event;
  /** The night so far, in seq order. */
  history: readonly HistoryEntry[];
  /** The available balance just before this event. */
  balance: number;
}

/**
 * Read one fact by name.
 *
 * Returns undefined when the fact is missing, which the caller turns into
 * null in the response.
 */
export function readFact(keyword: string, context: FactContext): unknown {
  const { session, event } = context;

  // --- event fields --------------------------------------------------------

  if (keyword.startsWith('event.')) {
    return readEventField(event, keyword);
  }

  // --- built-in facts ------------------------------------------------------

  switch (keyword) {
    case 'account.balance':
      return context.balance;

    case 'txn.hour':
      return dhakaHour(event);

    case 'txn.geo_is_home':
      return geoIsHome(event);

    case 'txn.amount_pct_of_monthly_avg':
      return amountPctOfMonthlyAvg(event);

    case 'counterparty.is_new':
      return counterpartyIsNew(event);

    case 'counterparty.first_seen_days':
      return counterpartyFirstSeenDays(event);

    case 'counterparty.confirmed_fraud':
      return counterpartyConfirmedFraud(event, session.confirmedFraudPayees);

    case 'counterparty.mins_since_beneficiary_add':
      return counterpartyMinsSinceBeneficiaryAdd(event, beneficiaryAdds(session));

    default:
      break;
  }

  // --- features ------------------------------------------------------------

  if (keyword.startsWith('f.')) {
    if (!isKnownKeyword(keyword)) return undefined;
    const now = Date.parse(event.ts);
    if (Number.isNaN(now)) return undefined;
    return computeFeature(keyword, {
      current: event,
      now,
      history: context.history,
    });
  }

  return undefined;
}

/**
 * The last time each customer added each payee as a beneficiary.
 *
 * Keyed by "<customer>|<payee>".
 */
export function beneficiaryAdds(session: Session): Map<string, number> {
  const adds = new Map<string, number>();
  for (const entry of session.history) {
    if (entry.event.type !== 'BENEFICIARY_ADD') continue;
    const customerId = entry.event.customer?.id;
    const payee = entry.event.beneficiary?.account_id;
    if (customerId === undefined || payee === undefined) continue;
    adds.set(`${customerId}|${payee}`, entry.tsMs);
  }
  return adds;
}

/**
 * The facts a response carries.
 *
 * Every fact the live ruleset reads, with null for a missing value.
 */
export function collectFacts(
  ruleset: CompiledRuleset | null,
  context: FactContext,
): Record<string, unknown> {
  const facts: Record<string, unknown> = {};
  for (const keyword of factsReadByRuleset(ruleset)) {
    if (keyword.startsWith('event.')) continue;
    const value = readFact(keyword, context);
    facts[keyword] = value === undefined ? null : value;
  }
  return facts;
}

/** The facts one condition reads, for the rule engine to evaluate. */
export function factsOfLeaf(leaf: LeafCondition): string {
  return leaf.fact;
}
