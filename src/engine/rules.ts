/**
 * The rule engine (Rule Language §1.2).
 *
 * The rules of the live ruleset are evaluated in priority order, lower first,
 * with ties broken by id in ascending code-point order. A rule that matches
 * contributes its outcome to the answer. A rule with `stop: true` ends the
 * evaluation: no further rule is read.
 *
 * Every matching rule contributes. "Stop" means no more rules are *read*, not
 * that the earlier matches are forgotten.
 */

import type { CompiledRule, CompiledRuleset, ReasonCode } from '../domain/types.js';
import { evaluate, type FactLookup } from './evaluate.js';

export interface RuleOutcome {
  /** The decision the ruleset settled on. */
  decision: 'APPROVE' | 'HOLD' | 'DECLINE';
  /** The reason codes, in the order the matching rules gave them. */
  reason_codes: ReasonCode[];
  /** The ids of the rules that matched, in evaluation order. */
  matched_rules: string[];
  /** Whether any matching rule asked for the account to be frozen. */
  freeze: boolean;
}

/**
 * Run the ruleset against the facts.
 *
 * When no rule matches, the ruleset's default is the answer.
 */
export function runRules(ruleset: CompiledRuleset, lookup: FactLookup): RuleOutcome {
  const matched_rules: string[] = [];
  const reason_codes: ReasonCode[] = [];
  let decision: 'APPROVE' | 'HOLD' | 'DECLINE' | undefined;
  let freeze = false;

  for (const rule of ruleset.rules) {
    if (!evaluate(rule.when, lookup)) continue;

    matched_rules.push(rule.id);
    reason_codes.push(rule.then.reason);

    // The last matching rule before the stop decides the decision.
    decision = rule.then.decision;
    if (rule.then.freeze) freeze = true;

    if (rule.stop) break;
  }

  if (decision === undefined) {
    return {
      decision: ruleset.default.decision,
      reason_codes: [ruleset.default.reason],
      matched_rules,
      freeze,
    };
  }

  return { decision, reason_codes, matched_rules, freeze };
}

/**
 * The rules that matched, in evaluation order.
 *
 * Used to decide whether a matched DECLINE rule asked for a freeze
 * (Problem Statement §10.2, step 6).
 */
export function matchedRules(ruleset: CompiledRuleset, lookup: FactLookup): CompiledRule[] {
  const matched: CompiledRule[] = [];
  for (const rule of ruleset.rules) {
    if (!evaluate(rule.when, lookup)) continue;
    matched.push(rule);
    if (rule.stop) break;
  }
  return matched;
}
