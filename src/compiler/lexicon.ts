/**
 * The lexical layer of the rule compiler.
 *
 * The desk speaks its rules in English (Rule Language §1.7). This module maps
 * the English phrases the desk uses to the keywords of the table (§2).
 *
 * The conventions of §1.7 that this layer encodes:
 *   - Numbers are in digits, exactly as in the rule: 50000, 60, -5.
 *   - Open text values are in double quotes, with case and spacing kept.
 *   - Published enum values may be said in plain words.
 *   - Boundaries are exact: "or more", "at least", "or less", "no more than",
 *     "more than", "less than". Never "over", "under", "above", "below",
 *     "up to", "within", "between", "around", "about".
 *   - Types are named when they differ: "the number 1", "the string "7000"".
 */

import { AGE_BANDS, ENTRY_MODES, RAILS, SEGMENTS } from '../domain/types.js';

/** A comparison operator, in the words §1.7 defines for it. */
export type BoundaryOp = 'gte' | 'lte' | 'gt' | 'lt' | 'eq' | 'neq';

/** A value together with the type the desk named for it. */
export interface ParsedValue {
  value: string | number | boolean | null;
  /** True when the text named a type explicitly ("the number 1"). */
  typed: boolean;
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/**
 * A number as the desk writes it: digits, optionally negative.
 *
 * Never spelled out, rounded, abbreviated or separated (§1.7).
 */
const NUMBER_PATTERN = /-?\d+/g;

/** Every number in a text, in the order it appears. */
export function findNumbers(text: string): number[] {
  const matches = text.match(NUMBER_PATTERN);
  if (!matches) return [];
  return matches.map((m) => Number.parseInt(m, 10));
}

// ---------------------------------------------------------------------------
// Quoted open text values
// ---------------------------------------------------------------------------

/**
 * A double-quoted value, with case, spacing and Bangla kept (§1.7).
 *
 * The pattern is intentionally permissive about what is inside, but strict
 * about the quotes: a value always has both.
 */
const QUOTED_PATTERN = /"([^"]*)"/g;

/** Every quoted value in a text, in the order it appears. */
export function findQuotedValues(text: string): string[] {
  const values: string[] = [];
  for (const match of text.matchAll(QUOTED_PATTERN)) {
    values.push(match[1] ?? '');
  }
  return values;
}

// ---------------------------------------------------------------------------
// Enumerations said in plain words
// ---------------------------------------------------------------------------

/**
 * Published enum values the desk may say in plain words (§1.7).
 *
 * Each entry maps the spoken phrase to the value itself.
 */
export const ENUM_PHRASES: ReadonlyMap<string, string> = new Map([
  // Rails
  ['sent by npsb', 'NPSB'],
  ['sent by beftn', 'BEFTN'],
  ['sent by rtgs', 'RTGS'],
  ['sent by internal', 'INTERNAL'],
  ['npsb', 'NPSB'],
  ['beftn', 'BEFTN'],
  ['rtgs', 'RTGS'],
  ['internal rail', 'INTERNAL'],
  // Segments
  ['student customers', 'STUDENT'],
  ['salaried customers', 'SALARIED'],
  ['business customers', 'BUSINESS'],
  ['elderly customers', 'ELDERLY'],
  ['expatriate family customers', 'EXPAT_FAMILY'],
  ['expat family customers', 'EXPAT_FAMILY'],
  ['general customers', 'GENERAL'],
  ['students', 'STUDENT'],
  ['salaried', 'SALARIED'],
  ['business', 'BUSINESS'],
  ['elderly', 'ELDERLY'],
  ['expatriate families', 'EXPAT_FAMILY'],
  ['general', 'GENERAL'],
  // Age bands
  ['aged 18 to 25', '18-25'],
  ['aged 18-25', '18-25'],
  ['aged 26 to 35', '26-35'],
  ['aged 26-35', '26-35'],
  ['aged 36 to 45', '36-45'],
  ['aged 36-45', '36-45'],
  ['aged 46 to 59', '46-59'],
  ['aged 46-59', '46-59'],
  ['aged 60 or more', '60+'],
  ['aged 60+', '60+'],
  ['60 or older', '60+'],
  // Entry modes
  ['online', 'ONLINE'],
  ['at a point of sale', 'POS'],
  ['point of sale', 'POS'],
  ['in person', 'POS'],
]);

/** All enum values the table allows, for validation. */
export const ENUM_VALUES: ReadonlySet<string> = new Set([
  ...RAILS,
  ...SEGMENTS,
  ...AGE_BANDS,
  ...ENTRY_MODES,
]);

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

/**
 * The boundary phrases §1.7 allows, and the operator each one means.
 *
 * The order matters: longer phrases are matched first, so "no more than"
 * is never read as "more than".
 */
export const BOUNDARY_PHRASES: ReadonlyArray<readonly [string, BoundaryOp]> = [
  ['no more than', 'lte'],
  ['at most', 'lte'],
  ['or less', 'lte'],
  ['less than or equal to', 'lte'],
  ['at least', 'gte'],
  ['or more', 'gte'],
  ['greater than or equal to', 'gte'],
  ['more than', 'gt'],
  ['less than', 'lt'],
  ['exactly', 'eq'],
  ['is equal to', 'eq'],
  ['equals', 'eq'],
];

/**
 * The filler the desk puts between a number and its boundary phrase, as in
 * "60 minutes ago or less" and "2 or more times".
 */
export const UNIT_FILLERS: readonly string[] = [
  'minutes ago ',
  'minutes ',
  'minute ago ',
  'minute ',
  'hours ago ',
  'hours ',
  'hour ago ',
  'hour ',
  'times ',
  'time ',
  'ago ',
];

// ---------------------------------------------------------------------------
// Outcome words (§1.7)
// ---------------------------------------------------------------------------

export const DECISION_WORDS: ReadonlyMap<string, 'APPROVE' | 'HOLD' | 'DECLINE'> = new Map([
  ['approve', 'APPROVE'],
  ['approve it', 'APPROVE'],
  ['hold', 'HOLD'],
  ['hold it', 'HOLD'],
  ['hold it for the analysts', 'HOLD'],
  ['for the analysts', 'HOLD'],
  ['decline', 'DECLINE'],
  ['decline it', 'DECLINE'],
]);

export const REASON_WORDS: ReadonlyMap<string, string> = new Map([
  ['as an account takeover', 'ACCOUNT_TAKEOVER'],
  ['as account takeover', 'ACCOUNT_TAKEOVER'],
  ['as mule activity', 'MULE_ACTIVITY'],
  ['as a mule activity', 'MULE_ACTIVITY'],
  ['as social engineering scam', 'SOCIAL_ENGINEERING_SCAM'],
  ['as a social engineering scam', 'SOCIAL_ENGINEERING_SCAM'],
  ['as card testing', 'CARD_TESTING'],
  ['as dormant reactivation', 'DORMANT_REACTIVATION'],
  ['as a dormant reactivation', 'DORMANT_REACTIVATION'],
  ['with no fraud reason', 'NONE'],
  ['with no reason', 'NONE'],
]);

export const FREEZE_WORDS = ['freeze the account', 'and freeze the account', 'freeze it'];

/**
 * The phrases that say the rule stops.
 *
 * The text is normalised before it is searched, so "don't" is spelled
 * "do not" here.
 */
export const STOP_WORDS = [
  "don't check any further rules",
  'do not check any further rules',
  "don't check any more rules",
  'do not check any more rules',
  'stop checking',
];

export const CONTINUE_WORDS = ['keep checking the rest', 'continue checking', 'keep checking'];

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** The contractions the desk writes, and how they are read. */
const EXPANSIONS: Readonly<Record<string, string>> = {
  "it's": 'it is',
  "that's": 'that is',
  "don't": 'do not',
  "doesn't": 'does not',
  "isn't": 'is not',
  "can't": 'cannot',
  "won't": 'will not',
  "they've": 'they have',
  "we've": 'we have',
};

/** Lower-case and collapse whitespace, for matching the desk's wording. */
export function normalise(text: string): string {
  return normaliseWithMap(text).text;
}

/**
 * Lower-case and collapse whitespace, and say where each character of the
 * result came from.
 *
 * Normalising can change the length of the text: "it's" becomes "it is" and
 * a run of spaces becomes one. The map gives the offset in the original text
 * for each offset in the normalised text, so a value that keeps its case can
 * still be read from the original.
 */
export function normaliseWithMap(text: string): {
  text: string;
  /** offsets[i] is the offset in the original text of normalised[i]. */
  offsets: number[];
} {
  const offsets: number[] = [];
  let result = '';

  const push = (piece: string, originalStart: number): void => {
    for (let i = 0; i < piece.length; i += 1) {
      offsets.push(originalStart + i);
    }
    result += piece;
  };

  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);

    // Whitespace collapses to a single space.
    const space = rest.match(/^\s+/);
    if (space) {
      push(' ', index);
      index += space[0].length;
      continue;
    }

    // The desk uses contractions freely: "it's", "don't", "customer's".
    const contraction = rest.match(
      /^(?:it's|that's|don't|doesn't|isn't|can't|won't|they've|we've)\b/i,
    );
    if (contraction) {
      const expanded = EXPANSIONS[contraction[0].toLowerCase()];
      if (expanded) {
        push(expanded, index);
        index += contraction[0].length;
        continue;
      }
    }

    // A curly apostrophe is the same as a straight one.
    const quote = rest[0];
    if (quote === '’' || quote === "'") {
      push("'", index);
      index += 1;
      continue;
    }

    push((text[index] ?? '').toLowerCase(), index);
    index += 1;
  }

  // Trim: drop the leading and trailing space that was added.
  let start = 0;
  let end = result.length;
  while (start < end && result[start] === ' ') start += 1;
  while (end > start && result[end - 1] === ' ') end -= 1;

  return {
    text: result.slice(start, end),
    offsets: offsets.slice(start, end),
  };
}

/** Collapse whitespace but keep the original case and punctuation. */
export function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Find a phrase in the text, case-insensitively.
 *
 * Returns the index of the match, or -1.
 */
export function indexOfPhrase(text: string, phrase: string): number {
  return normalise(text).indexOf(normalise(phrase));
}
