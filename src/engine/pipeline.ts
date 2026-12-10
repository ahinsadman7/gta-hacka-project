/**
 * The decision pipeline (Problem Statement §10.2).
 *
 * Every valid, new money event goes through these steps in this order. The
 * first step that produces a response ends the pipeline, except that steps
 * 5-7 always follow step 4.
 *
 *   1. Money coming in. Credit the amount; respond APPROVE with ["NONE"].
 *   2. Frozen account. DECLINE with ["ACCOUNT_FROZEN"].
 *   3. Funds. Available balance lower than amount: DECLINE with
 *      ["INSUFFICIENT_FUNDS"].
 *   4. Rule engine. Evaluate the live ruleset.
 *   5. Hold capacity. A HOLD with no capacity left becomes APPROVE with
 *      ["HOLD_CAPACITY_EXCEEDED"].
 *   6. Freeze. A DECLINE from a rule that asked for a freeze freezes the
 *      account.
 *   7. Apply and store. Apply the money effect and set balance_after.
 *
 * Non-money events skip all of these steps.
 */

import type { DecisionResponse, Event, FreezeAction, ReasonCode } from '../domain/types.js';
import { compileRuleset } from '../compiler/ruleset.js';
import { isMoneyEvent, isMoneyIn, isMoneyOut } from '../domain/classification.js';
import type { Session } from '../session/session.js';
import { consumeHoldCapacity, hasHoldCapacity } from '../session/session.js';
import { collectFacts, readFact, type FactContext } from '../features/facts.js';
import { runRules } from './rules.js';

/** The response for an event that is not a money event (§8.2). */
export function ackResponse(): DecisionResponse {
  return {
    decision: 'ACK',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
  };
}

/**
 * Explain a decision in words.
 *
 * The explanation is not scored, but it must be faithful to the rules and
 * facts that produced it (Problem Statement §8.2).
 */
function explain(
  decision: string,
  reasonCodes: ReasonCode[],
  matchedRules: string[],
  facts: Record<string, unknown>,
): string {
  const parts: string[] = [];
  if (matchedRules.length > 0) {
    parts.push(`${decision} by ${matchedRules.join(', ')} (${reasonCodes.join(', ')})`);
  } else {
    parts.push(`${decision} (${reasonCodes.join(', ')})`);
  }

  const read = Object.entries(facts)
    .map(([name, value]) => `${name}=${value === null ? 'null' : String(value)}`)
    .join(', ');

  if (read.length > 0) parts.push(`facts: ${read}.`);
  return parts.join('; ');
}

/**
 * Route any validated event to its handler and return the HTTP response body.
 */
export function handleEvent(session: Session, event: Event): DecisionResponse {
  switch (event.type) {
    case 'SESSION_START': {
      if (event.config?.rules) {
        const compiled = compileRuleset(event.config.rules);
        session.ruleset = compiled;
        session.rulesetVersion = compiled.version;
      }
      return ackResponse();
    }

    case 'RULES_UPDATE': {
      if (event.rules) {
        const compiled = compileRuleset(event.rules);
        session.ruleset = compiled;
        session.rulesetVersion = compiled.version;
      }
      return ackResponse();
    }

    case 'ANALYST_VERDICT':
      applyVerdict(session, event);
      return ackResponse();

    case 'SESSION_END':
      session.ended = true;
      return ackResponse();

    default:
      if (isMoneyEvent(event.type)) {
        return decideMoneyEvent(session, event);
      }
      return ackResponse();
  }
}

/**
 * Run the pipeline for one money event and apply its money effect.
 *
 * The session is updated in place: the balance, the freeze and the hold
 * reservations.
 */
export function decideMoneyEvent(session: Session, event: Event): DecisionResponse {
  const accountId = event.account_id ?? '';
  const amount = event.amount ?? 0;
  const account = session.accounts.get(accountId);

  const balanceBefore = account?.availableBalance ?? 0;

  const factContext: FactContext = {
    session,
    event,
    history: session.history,
    balance: balanceBefore,
  };

  // --- step 1: money coming in ---------------------------------------------

  if (isMoneyIn(event.type)) {
    if (account) account.availableBalance += amount;

    return {
      decision: 'APPROVE',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
      balance_after: account?.availableBalance ?? null,
      facts: {},
      explanation: `Money coming in: credited ${amount}.`,
    };
  }

  // --- step 2: frozen account ----------------------------------------------

  if (account?.frozen) {
    return {
      decision: 'DECLINE',
      reason_codes: ['ACCOUNT_FROZEN'],
      matched_rules: [],
      actions: [],
      balance_after: balanceBefore,
      facts: {},
      explanation: 'The account is frozen.',
    };
  }

  // --- step 3: funds --------------------------------------------------------

  if (balanceBefore < amount) {
    return {
      decision: 'DECLINE',
      reason_codes: ['INSUFFICIENT_FUNDS'],
      matched_rules: [],
      actions: [],
      balance_after: balanceBefore,
      facts: {},
      explanation: `The available balance is ${balanceBefore}, which is less than ${amount}.`,
    };
  }

  // --- step 4: the rule engine ---------------------------------------------

  const ruleset = session.ruleset;
  let decision: 'APPROVE' | 'HOLD' | 'DECLINE';
  let reasonCodes: ReasonCode[];
  let matchedRules: string[];
  let freeze = false;

  if (ruleset) {
    const outcome = runRules(ruleset, (keyword) => readFact(keyword, factContext));
    decision = outcome.decision;
    reasonCodes = outcome.reason_codes;
    matchedRules = outcome.matched_rules;
    freeze = outcome.freeze;
  } else {
    decision = 'APPROVE';
    reasonCodes = ['NONE'];
    matchedRules = [];
  }

  // --- step 5: hold capacity ------------------------------------------------

  if (decision === 'HOLD') {
    const hour = dhakaHourOf(event);
    if (hour !== undefined && !hasHoldCapacity(session, hour)) {
      decision = 'APPROVE';
      reasonCodes = ['HOLD_CAPACITY_EXCEEDED'];
      // matched_rules does not change.
    }
  }

  // --- step 6: freeze -------------------------------------------------------

  const actions: FreezeAction[] = [];
  if (decision === 'DECLINE' && freeze) {
    actions.push({ type: 'FREEZE', account_id: accountId });
    if (account) account.frozen = true;
  }

  // --- step 7: apply and store ---------------------------------------------

  if (account) {
    if (decision === 'APPROVE') {
      account.availableBalance -= amount;
    } else if (decision === 'HOLD') {
      // A hold reserves the amount until an analyst decides.
      account.availableBalance -= amount;
      account.reserved += amount;
      const hour = dhakaHourOf(event);
      if (hour !== undefined) consumeHoldCapacity(session, hour);
      session.holds.set(event.seq, {
        seq: event.seq,
        account_id: accountId,
        amount,
        hour: hour ?? 0,
        resolved: false,
      });
    }
  }

  const facts = collectFacts(ruleset, factContext);

  return {
    decision,
    reason_codes: reasonCodes,
    matched_rules: matchedRules,
    actions,
    balance_after: account?.availableBalance ?? null,
    facts,
    explanation: explain(decision, reasonCodes, matchedRules, facts),
  };
}

/** The hour the Dhaka clock showed when the event happened. */
function dhakaHourOf(event: Event): number | undefined {
  const ms = Date.parse(event.ts);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms + 6 * 60 * 60_000).getUTCHours();
}

/**
 * Apply an analyst verdict to an earlier event (Problem Statement §10.4).
 *
 * A FRAUD verdict returns the reserved amount to the sender. A LEGIT verdict
 * turns the reservation into a final debit, and on an INTERNAL transfer
 * credits the receiving account.
 */
export function applyVerdict(
  session: Session,
  event: Event,
): { released: boolean; captured: boolean } {
  const refSeq = event.ref_seq;
  if (refSeq === undefined) return { released: false, captured: false };

  const hold = session.holds.get(refSeq);
  if (!hold || hold.resolved) return { released: false, captured: false };

  const sender = session.accounts.get(hold.account_id);
  const verdict = event.verdict;

  if (verdict === 'FRAUD') {
    if (sender) {
      sender.availableBalance += hold.amount;
      sender.reserved -= hold.amount;
    }
    hold.resolved = true;

    // A FRAUD verdict on a transfer marks the payee as a fraudster.
    const transfer = session.history.find((entry) => entry.seq === refSeq)?.event;
    const payee = transfer?.counterparty?.account_id;
    if (payee !== undefined) session.confirmedFraudPayees.add(payee);

    return { released: true, captured: false };
  }

  if (verdict === 'LEGIT') {
    // The reservation becomes a final debit: the balance already went down.
    if (sender) sender.reserved -= hold.amount;
    hold.resolved = true;

    const transfer = session.history.find((entry) => entry.seq === refSeq)?.event;
    if (transfer?.type === 'TRANSFER' && transfer.rail === 'INTERNAL') {
      const payee = transfer.counterparty?.account_id;
      const receiver = payee !== undefined ? session.accounts.get(payee) : undefined;
      if (receiver) receiver.availableBalance += hold.amount;
    }

    return { released: false, captured: true };
  }

  return { released: false, captured: false };
}

/** True when the event type moves money out of an account. */
export function isOutgoing(event: Event): boolean {
  return isMoneyOut(event.type);
}
