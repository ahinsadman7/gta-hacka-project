/**
 * Compiling a whole ruleset (Rule Language §1.8).
 *
 * A ruleset is compiled as a unit. If any one rule cannot be read exactly,
 * the whole ruleset fails: the service answers 422 COMPILATION_FAILED.
 *
 * "After a failed SESSION_START the night exists with its config and
 * accounts but no rules: every event that reaches the rule engine gets the
 * ruleset's default. After a failed RULES_UPDATE the previous ruleset stays
 * in force." (§1.8)
 */

import type { CompiledRule, CompiledRuleset, RawRuleset } from '../domain/types.js';
import { CompilationError, compileRule } from './compiler.js';

export { CompilationError };

/**
 * Compile a ruleset.
 *
 * Rules are evaluated in priority order, lower first, and ties are broken by
 * id in ascending code-point order (Rule Language §1.2). A rule with
 * `enabled: false` is skipped completely, but its text still has to be
 * readable: it is a rule of the ruleset either way.
 */
export function compileRuleset(raw: RawRuleset): CompiledRuleset {
  const compiled: CompiledRule[] = [];

  for (const rule of raw.rules) {
    if (!rule.enabled) continue;
    compiled.push(compileRule(rule.id, rule.text));
  }

  compiled.sort((a, b) => {
    const priorityA = priorityOf(raw, a.id);
    const priorityB = priorityOf(raw, b.id);
    if (priorityA !== priorityB) return priorityA - priorityB;
    // Ties are broken by id in ascending code-point order.
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return {
    version: raw.version,
    default: raw.default,
    rules: compiled,
  };
}

/** The priority of a rule, taken from the raw ruleset. */
function priorityOf(raw: RawRuleset, id: string): number {
  return raw.rules.find((rule) => rule.id === id)?.priority ?? 0;
}

/** The ids of the rules that are enabled, in evaluation order. */
export function enabledRuleIds(raw: RawRuleset, compiled: CompiledRuleset): string[] {
  const disabled = new Set(raw.rules.filter((rule) => !rule.enabled).map((rule) => rule.id));
  return compiled.rules.map((rule) => rule.id).filter((id) => !disabled.has(id));
}
