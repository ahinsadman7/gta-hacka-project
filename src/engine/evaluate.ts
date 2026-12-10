/**
 * Evaluating a compiled condition (Rule Language §1.3).
 *
 * A condition is a tree of all, any, not and leaf comparisons. A leaf is
 * true when its comparison holds against the fact's value.
 *
 * A fact that is missing never satisfies a comparison, whatever the operator
 * says: there is nothing to compare. Only `is_missing` is true for a missing
 * fact.
 */

import type { Condition, LeafCondition } from '../domain/types.js';

export type FactLookup = (keyword: string) => unknown;

/** Compare one value against a condition's value. */
function compare(actual: unknown, leaf: LeafCondition): boolean {
  const { op } = leaf;
  const expected = leaf.value;

  if (op === 'is_missing') {
    return actual === undefined || actual === null;
  }

  // A missing fact never satisfies a comparison.
  if (actual === undefined || actual === null) return false;

  switch (op) {
    case 'eq':
      return actual === expected;

    case 'neq':
      // A list of values means "is not one of these".
      if (Array.isArray(expected)) {
        return !expected.some((value) => value === actual);
      }
      return actual !== expected;

    case 'gt':
      return compareNumbers(actual, expected, (a, b) => a > b);

    case 'gte':
      return compareNumbers(actual, expected, (a, b) => a >= b);

    case 'lt':
      return compareNumbers(actual, expected, (a, b) => a < b);

    case 'lte':
      return compareNumbers(actual, expected, (a, b) => a <= b);

    case 'in':
      if (!Array.isArray(expected)) return actual === expected;
      return expected.some((value) => value === actual);

    case 'not_in':
      if (!Array.isArray(expected)) return actual !== expected;
      return !expected.some((value) => value === actual);

    case 'contains_any': {
      // "contains any of these, ignoring case".
      if (!Array.isArray(expected)) return false;
      const haystack = String(actual).toLowerCase();
      return expected.some((value) => haystack.includes(String(value).toLowerCase()));
    }

    default:
      return false;
  }
}

/** Compare two numbers, or two strings that read as numbers. */
function compareNumbers(
  actual: unknown,
  expected: unknown,
  test: (a: number, b: number) => boolean,
): boolean {
  const a = toNumber(actual);
  const b = toNumber(expected);
  if (a === undefined || b === undefined) return false;
  return test(a, b);
}

/** Read a value as a number, or undefined when it is not one. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isNaN(value) ? undefined : value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  return undefined;
}

/**
 * Is the condition true?
 *
 * A group with no children is true for `all` and false for `any`: "all of an
 * empty list of conditions are met, which is always true" and "one of an
 * empty list of values, which is never true" (Rule Language §1.7).
 */
export function evaluate(condition: Condition, lookup: FactLookup): boolean {
  if ('all' in condition) {
    return condition.all.every((child) => evaluate(child, lookup));
  }

  if ('any' in condition) {
    return condition.any.some((child) => evaluate(child, lookup));
  }

  if ('not' in condition) {
    return !evaluate(condition.not, lookup);
  }

  return compare(lookup(condition.fact), condition);
}
