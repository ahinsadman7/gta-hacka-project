/**
 * The deterministic rule compiler (Rule Language §1).
 *
 * Turns one rule's English text into the exact rule the engine runs:
 *
 *   { id, when: condition, then: { decision, reason, freeze }, stop }
 *
 * The desk's conventions (§1.7) are what make this possible:
 *   - the outcome may come first or last, in one sentence or two;
 *   - groups are said as "both ... and ...", "either ... or ...", "all of
 *     these: ...", "any one of these: ..." or a spoken list;
 *   - every number is in digits, every open text value is in double quotes;
 *   - the boundary words are exact;
 *   - the outcome words are fixed, and "stop" is always said.
 *
 * If a text cannot be read exactly, the compiler refuses it. A ruleset that
 * cannot be compiled is answered 422 COMPILATION_FAILED (§1.8); silently
 * dropping a condition would produce wrong decisions instead.
 */

import type {
  CompiledRule,
  Condition,
  ConditionValue,
  LeafCondition,
  Operator,
  RuleReason,
} from '../domain/types.js';
import { isKnownKeyword } from '../domain/keywords.js';
import {
  BOUNDARY_PHRASES,
  CONTINUE_WORDS,
  DECISION_WORDS,
  ENUM_PHRASES,
  FREEZE_WORDS,
  REASON_WORDS,
  STOP_WORDS,
  findNumbers,
  findQuotedValues,
  normalise,
  normaliseWithMap,
  tidy,
} from './lexicon.js';
import { allFactPhrases, type FactPhrase } from './phrases.js';

export class CompilationError extends Error {
  readonly ruleId: string | undefined;

  constructor(ruleId: string | undefined, message: string) {
    super(message);
    this.name = 'CompilationError';
    this.ruleId = ruleId;
  }
}

// ---------------------------------------------------------------------------
// The scanner
// ---------------------------------------------------------------------------

/**
 * A cursor over the rule text.
 *
 * The text is normalised once (lower-case, collapsed whitespace) so that
 * matching is insensitive to case and spacing, but the original text is kept
 * for the values that keep their case ("GROCERY").
 */
class Scanner {
  readonly original: string;
  readonly text: string;
  /** offsets[i] is the offset in the original text of text[i]. */
  private readonly offsets: number[];
  position = 0;

  constructor(original: string) {
    this.original = original;
    const mapped = normaliseWithMap(original);
    this.text = mapped.text;
    this.offsets = mapped.offsets;
  }

  get rest(): string {
    return this.text.slice(this.position);
  }

  /**
   * The original text at the cursor, with its case kept.
   *
   * The normalised text is what the desk's wording is matched against, but
   * an open text value keeps the case it was written in: "GROCERY".
   */
  get restOriginal(): string {
    const start = this.offsets[this.position];
    if (start === undefined) return '';
    return this.original.slice(start);
  }

  /**
   * The original text for a slice of the normalised text, with its case kept.
   *
   * The slice is given by offsets into the normalised text.
   */
  originalSlice(start: number, end: number): string {
    const from = this.offsets[start];
    const to = this.offsets[end];
    if (from === undefined) return '';
    return this.original.slice(from, to ?? this.original.length);
  }

  get done(): boolean {
    return this.position >= this.text.length;
  }

  /**
   * Does the text at the cursor start with this phrase?
   *
   * The phrase is matched literally, spacing included: " or " is three
   * characters and means three characters.
   */
  startsWith(phrase: string): boolean {
    return this.rest.startsWith(phrase);
  }

  /** Does the phrase appear anywhere after the cursor? */
  includes(phrase: string): boolean {
    return this.rest.includes(normalise(phrase));
  }

  indexOf(phrase: string): number {
    return this.rest.indexOf(normalise(phrase));
  }

  skip(length: number): void {
    this.position += length;
  }

  /** Consume a phrase if it is here. */
  eat(phrase: string): boolean {
    if (!this.startsWith(phrase)) return false;
    this.skip(phrase.length);
    return true;
  }

  /** Consume a phrase anywhere ahead, up to `limit`. */
  eatUpTo(phrase: string, limit: number): boolean {
    const index = this.rest.indexOf(normalise(phrase), 0);
    if (index < 0 || index > limit) return false;
    this.skip(index + phrase.length);
    return true;
  }

  /** Skip to the first of the given phrases, whichever comes first. */
  skipToAny(phrases: readonly string[]): { phrase: string; index: number } | null {
    let best: { phrase: string; index: number } | null = null;
    for (const phrase of phrases) {
      const index = this.rest.indexOf(normalise(phrase));
      if (index >= 0 && (best === null || index < best.index)) {
        best = { phrase, index };
      }
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// Matching a fact phrase
// ---------------------------------------------------------------------------

/**
 * The fact phrases, ordered so the longest phrase is tried first: two
 * phrases may both match at the same place, and the more specific one wins.
 */
const SORTED_PHRASES: FactPhrase[] = allFactPhrases()
  .flatMap((entry) => entry.phrases.map((phrase) => ({ keyword: entry.keyword, phrase })))
  .sort((a, b) => b.phrase.length - a.phrase.length)
  .map(({ keyword, phrase }) => ({ keyword, phrases: [phrase] }));

interface FactMatch {
  keyword: string;
  /** How many characters of the text the phrase covers. */
  length: number;
  /** The comparison the phrase carried with it, if any. */
  comparison?: { op: Operator; value: ConditionValue | ConditionValue[] };
}

/**
 * The facts whose value is a boolean.
 *
 * A boolean fact may be said as a plain sentence with no operator, e.g.
 * "it's a transfer to a payee they have never paid before", which means the
 * fact is true.
 */
const BOOLEAN_FACTS: ReadonlySet<string> = new Set([
  'counterparty.is_new',
  'counterparty.confirmed_fraud',
  'txn.geo_is_home',
  'event.success',
]);

/**
 * Phrases that carry their own count.
 *
 * The desk sometimes puts the count inside the phrase: "the account has
 * already sent 1 or more outgoing payments in the 10 minutes before this
 * one". The phrase is matched in two parts: the text before the count, and
 * the text after it. The count and its boundary are read between them.
 *
 * Each entry is [prefix, suffix] and both are matched literally.
 */
const COUNTED_PHRASES: ReadonlyArray<readonly [string, string, string]> = [
  [
    'f.out_count_10m',
    'this account already made ',
    'outgoing payment (a transfer, mfs cash-out, card payment or bill payment) in the 10 minutes before this one',
  ],
  [
    'f.out_count_10m',
    'this account already made ',
    'outgoing payments in the 10 minutes before this one',
  ],
  [
    'f.out_count_15m',
    'this account already made ',
    'outgoing payments in the 15 minutes before this one',
  ],
  [
    'f.out_count_20m',
    'this account already made ',
    'outgoing payments in the 20 minutes before this one',
  ],
  [
    'f.out_count_25m',
    'this account already made ',
    'outgoing payments in the 25 minutes before this one',
  ],
  [
    'f.out_count_30m',
    'this account already made ',
    'outgoing payments in the 30 minutes before this one',
  ],
  [
    'f.out_count_60m',
    'this account already made ',
    'outgoing payments in the 60 minutes before this one',
  ],
  [
    'f.out_count_10m',
    'the account has already sent ',
    'outgoing payments (transfers, mfs cash-outs, card payments or bill payments) in the 10 minutes before this one',
  ],
  [
    'f.out_count_10m',
    'the account has already sent ',
    'outgoing payments in the 10 minutes before this one',
  ],
  [
    'f.out_count_15m',
    'the account has already sent ',
    'outgoing payments in the 15 minutes before this one',
  ],
  [
    'f.out_count_20m',
    'the account has already sent ',
    'outgoing payments in the 20 minutes before this one',
  ],
  [
    'f.out_count_25m',
    'the account has already sent ',
    'outgoing payments in the 25 minutes before this one',
  ],
  [
    'f.out_count_30m',
    'the account has already sent ',
    'outgoing payments in the 30 minutes before this one',
  ],
  [
    'f.out_cnt_60m',
    'the account has already sent ',
    'outgoing payments in the 60 minutes before this one',
  ],
  [
    'f.failed_logins_20m',
    'the customer has failed to log in ',
    'times in the 20 minutes before this one',
  ],
  [
    'f.failed_logins_30m',
    'the customer has failed to log in ',
    'times in the 30 minutes before this one',
  ],
  [
    'f.failed_logins_45m',
    'the customer has failed to log in ',
    'times in the 45 minutes before this one',
  ],
  [
    'f.failed_logins_45m',
    'the customer has failed to log in ',
    'times in the 45 minutes before this event',
  ],
  [
    'f.failed_logins_60m',
    'the customer has failed to log in ',
    'times in the 60 minutes before this one',
  ],
  ['f.failed_25m', 'the customer has failed to log in ', 'times in the 25 minutes before this one'],
];

/**
 * Read a count and the boundary that goes with it.
 *
 * The desk writes the pair in either order:
 *   - count first:  "sent 1 or more outgoing payments"
 *   - boundary first: "made at least 1 outgoing payment"
 *
 * A unit may sit between the count and the boundary, as in "2 or more times".
 *
 * Returns the operator, the count and how many characters the pair covers.
 */
function readCountAndBoundary(
  text: string,
): { op: Operator; number: number; length: number } | null {
  const skipSpace = (from: number): number => {
    const space = text.slice(from).match(/^\s*/)?.[0].length ?? 0;
    return from + space;
  };

  const readBoundary = (from: number): { op: Operator; length: number } | null => {
    for (const [phrase, op] of BOUNDARY_PHRASES) {
      if (text.slice(from).startsWith(normalise(phrase))) {
        return { op, length: phrase.length };
      }
    }
    return null;
  };

  // The pair may sit after a space: "made at least 1 outgoing payment".
  const start = skipSpace(0);

  // Count first: "1 or more".
  const countMatch = text.slice(start).match(/^(-?\d+)/);
  if (countMatch) {
    const afterCount = start + countMatch[0].length;
    const unit = text.slice(afterCount).match(/^\s*(times?|minutes?|taka)\b/);
    const afterUnit = afterCount + (unit?.[0].length ?? 0);
    const boundary = readBoundary(skipSpace(afterUnit));
    if (boundary) {
      return {
        op: boundary.op,
        number: Number.parseInt(countMatch[1] ?? '', 10),
        length: skipSpace(afterUnit) + boundary.length,
      };
    }
  }

  // Boundary first: "at least 1".
  const boundaryFirst = readBoundary(start);
  if (boundaryFirst) {
    const afterBoundary = skipSpace(start + boundaryFirst.length);
    const count = text.slice(afterBoundary).match(/^(-?\d+)/);
    if (count) {
      return {
        op: boundaryFirst.op,
        number: Number.parseInt(count[1] ?? '', 10),
        length: afterBoundary + count[0].length,
      };
    }
  }

  return null;
}

/**
 * Find the fact phrase at the cursor.
 *
 * A phrase may be preceded by "the", "a" or "an" in the desk's wording, so
 * the search is tried with and without that article.
 */
function matchFact(scanner: Scanner): FactMatch | null {
  // Skip any space before the phrase.
  const gap = scanner.rest.match(/^\s*/);
  const offset = gap?.[0].length ?? 0;

  // A phrase that carries its own count, e.g. "the account has already sent
  // 1 or more outgoing payments in the 10 minutes before this one".
  for (const [keyword, prefix, suffix] of COUNTED_PHRASES) {
    const head = normalise(prefix);
    if (!scanner.rest.slice(offset).startsWith(head)) continue;

    const afterPrefix = scanner.rest.slice(offset + head.length);

    // The count and its boundary sit between the two parts. The desk writes
    // them in either order: "sent 1 or more outgoing payments" puts the count
    // first, "made at least 1 outgoing payment" puts the boundary first.
    const read = readCountAndBoundary(afterPrefix);
    if (!read) continue;
    const { op, number, length } = read;

    // The last part of the phrase follows the count, with a space between.
    const gap = afterPrefix.slice(length).match(/^\s*/)?.[0].length ?? 0;
    const cursor = length + gap;

    const needle = normalise(suffix);
    if (!afterPrefix.slice(cursor).startsWith(needle)) continue;

    return {
      keyword,
      length: offset + head.length + cursor + needle.length,
      comparison: { op, value: number },
    };
  }

  for (const entry of SORTED_PHRASES) {
    for (const phrase of entry.phrases) {
      if (scanner.rest.slice(offset).startsWith(normalise(phrase))) {
        return { keyword: entry.keyword, length: offset + phrase.length };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// The value of a comparison
// ---------------------------------------------------------------------------

interface ValueMatch {
  value: string | number | boolean | null;
  length: number;
}

/**
 * Read the value a comparison is against.
 *
 * The desk writes open text in double quotes, numbers in digits, booleans as
 * "true" and "false", and null as "null". A value whose type is named
 * ("the number 1", "the string "7000"") keeps that type (§1.7).
 */
function matchValue(scanner: Scanner): ValueMatch | null {
  const rest = scanner.rest;
  const restOriginal = scanner.restOriginal;

  // A named type, e.g. "the number 1" or "the string "7000"".
  const typedMatch = rest.match(/^(\s*)(?:the\s+)?(number|string|boolean)\s+/);
  if (typedMatch) {
    const type = typedMatch[2];
    const afterType = rest.slice(typedMatch[0].length);

    if (type === 'number') {
      const number = afterType.match(/^-?\d+/);
      if (number) {
        return {
          value: Number.parseInt(number[0], 10),
          length: typedMatch[0].length + number[0].length,
        };
      }
    }
    if (type === 'string') {
      const quoted = afterType.match(/^"([^"]*)"/);
      if (quoted) {
        // The value keeps the case it was written in, so read it from the
        // original text rather than the normalised one.
        const originalQuoted = restOriginal.slice(typedMatch[0].length).match(/^"([^"]*)"/);
        return {
          value: originalQuoted?.[1] ?? quoted[1] ?? '',
          length: typedMatch[0].length + quoted[0].length,
        };
      }
    }
    if (type === 'boolean') {
      const bool = afterType.match(/^(true|false)\b/);
      if (bool) {
        return { value: bool[1] === 'true', length: typedMatch[0].length + bool[1]!.length };
      }
    }
    return null;
  }

  // A quoted open text value.
  const quoted = rest.match(/^(\s*)"([^"]*)"/);
  if (quoted) {
    // The value keeps the case it was written in, so read it from the
    // original text rather than the normalised one.
    const originalQuoted = restOriginal.match(/^(\s*)"([^"]*)"/);
    return { value: originalQuoted?.[2] ?? quoted[2] ?? '', length: quoted[0].length };
  }

  // A number.
  const number = rest.match(/^(\s*)-?\d+/);
  if (number) {
    const digits = number[0].trim();
    return {
      value: Number.parseInt(digits, 10),
      length: number[0].length,
    };
  }

  // A boolean.
  const bool = rest.match(/^(\s*)(true|false)\b/);
  if (bool) {
    return {
      value: bool[2] === 'true',
      length: (bool[1]?.length ?? 0) + bool[2]!.length,
    };
  }

  // null.
  if (/^\s*null\b/.test(rest)) {
    const match = rest.match(/^(\s*)null\b/)!;
    return { value: null, length: match[0].length };
  }

  // A published enum value, said in plain words.
  for (const [phrase, value] of ENUM_ENTRIES) {
    if (scanner.startsWith(phrase)) {
      return { value, length: phrase.length };
    }
  }

  return null;
}

/** The enum phrasings, longest first so "sent by npsb" wins over "npsb". */
const ENUM_ENTRIES: ReadonlyArray<readonly [string, string]> = [
  ...[...ENUM_PHRASES.entries()],
].sort((a, b) => b[0].length - a[0].length);

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

/**
 * Match the comparison operator and its value.
 *
 * The boundary words are exact (§1.7): "or more", "at least", "or less",
 * "no more than", "more than", "less than". "is not equal to" is only neq.
 */
function matchComparison(
  scanner: Scanner,
): { op: Operator; value: ConditionValue | ConditionValue[] } | null {
  // The comparison may be separated from the fact by a space.
  const lead = scanner.rest.match(/^\s*/)?.[0].length ?? 0;
  const rest = scanner.rest.slice(lead);

  // "is missing or null"
  if (/^is missing or null\b/.test(rest)) {
    scanner.skip(lead + 'is missing or null'.length);
    return { op: 'is_missing', value: null };
  }

  // "is not one of" / "is none of" / "is not equal to" / "is something other than"
  const listMatch = rest.match(/^is (not one of|none of|not equal to|something other than)\b/);
  if (listMatch) {
    const kind = listMatch[1];
    scanner.skip(lead + listMatch[0].length);
    const list = matchList(scanner);
    if (!list) return null;
    if (kind === 'not one of' || kind === 'none of') {
      return { op: 'not_in', value: list };
    }
    return { op: 'neq', value: list.length === 1 ? list[0]! : list };
  }

  // "is one of"
  const oneOfMatch = rest.match(/^is one of\b/);
  if (oneOfMatch) {
    scanner.skip(lead + oneOfMatch[0].length);
    const list = matchList(scanner);
    if (!list) return null;
    return { op: 'in', value: list };
  }

  // "contains any of these, ignoring case: ..."
  const containsMatch = rest.match(/^contains any of these,? ignoring case:?\s*/);
  if (containsMatch) {
    scanner.skip(lead + containsMatch[0].length);
    const list = matchList(scanner);
    if (!list) return null;
    return { op: 'contains_any', value: list };
  }

  // "is more than 5000", "is at least 5000", "is no more than 5000".
  //
  // The boundary phrase may be written with an "is" in front of it. The
  // longest phrase wins, so "no more than" is never read as "more than".
  if (rest.startsWith('is ')) {
    const afterIs = rest.slice(3);
    for (const [phrase, op] of BOUNDARY_PHRASES) {
      if (afterIs.startsWith(normalise(phrase))) {
        scanner.skip(lead + 3 + phrase.length);
        const value = matchValue(scanner);
        if (!value) return null;
        scanner.skip(value.length);
        // The desk writes the unit after the number: "at least 50000 Taka".
        const unit = scanner.rest.match(/^\s*(taka|takes)\b/);
        if (unit) scanner.skip(unit[0].length);
        return { op, value: value.value };
      }
    }
  }

  // Boundaries: the longest phrase wins.
  for (const [phrase, op] of BOUNDARY_PHRASES) {
    if (rest.startsWith(normalise(phrase))) {
      scanner.skip(lead + phrase.length);
      const value = matchValue(scanner);
      if (!value) return null;
      scanner.skip(value.length);
      return { op, value: value.value };
    }
  }

  // "is 50000 Taka or more": the desk may put the boundary after the value.
  // The equality is read first, and the trailing boundary upgrades it.
  if (rest.startsWith('is ')) {
    scanner.skip(lead + 3);
    const value = matchValue(scanner);
    if (!value) return null;
    scanner.skip(value.length);

    const trailing = matchTrailingBoundary(scanner);
    if (trailing) {
      scanner.skip(trailing.length);
      return { op: trailing.op, value: value.value };
    }

    return { op: 'eq', value: value.value };
  }

  // A number before the boundary phrase, as the desk writes it for a
  // duration: "60 minutes ago or less", "2 or more times".
  const numberFirst = scanner.rest.match(/^(\s*)(-?\d+)/);
  if (numberFirst) {
    const number = Number.parseInt(numberFirst[2] ?? '', 10);
    let cursor = numberFirst[0].length;

    // Skip the unit the desk puts between the number and the boundary.
    // The unit may be separated from the number by a space.
    const unitMatch = scanner.rest
      .slice(cursor)
      .match(/^(\s*)(minutes?\s+ago|minutes?|hours?\s+ago|hours?|times?|time|ago|taka)\b/);
    if (unitMatch) {
      cursor += unitMatch[0].length;
    }

    // The boundary phrase may be separated from the unit by a space.
    const gap = scanner.rest.slice(cursor).match(/^\s*/);
    cursor += gap?.[0].length ?? 0;

    for (const [phrase, op] of BOUNDARY_PHRASES) {
      if (scanner.rest.slice(cursor).startsWith(normalise(phrase))) {
        scanner.skip(cursor + phrase.length);
        return { op, value: number };
      }
    }
  }

  return null;
}

/**
 * Read a boundary phrase that follows a value.
 *
 * The desk writes "is 50000 Taka or more" and "is 60 minutes ago or less":
 * the equality comes first and the boundary says how to compare. This reads
 * that trailing boundary and gives the operator it means.
 */
function matchTrailingBoundary(scanner: Scanner): { op: Operator; length: number } | null {
  let cursor = scanner.rest.match(/^\s*/)?.[0].length ?? 0;

  // The unit the desk names after the value: "Taka", "minutes ago".
  const unit = scanner.rest
    .slice(cursor)
    .match(/^(taka|minutes?\s+ago|minutes?|hours?\s+ago|hours?|times?)\b/);
  if (unit) {
    cursor += unit[0].length;
  }

  const gap = scanner.rest.slice(cursor).match(/^\s*/)?.[0].length ?? 0;
  cursor += gap;

  for (const [phrase, op] of BOUNDARY_PHRASES) {
    if (scanner.rest.slice(cursor).startsWith(normalise(phrase))) {
      return { op, length: cursor + phrase.length };
    }
  }

  return null;
}

/**
 * Read a list of values: "is one of "BD", "X"" or an empty list.
 *
 * §1.7 allows "is none of these: "BD"" for a list of one element.
 */
function matchList(scanner: Scanner): Array<string | number | boolean | null> | null {
  const values: Array<string | number | boolean | null> = [];

  // An empty list is said as one, with what it gives.
  if (/^an empty list\b/.test(scanner.rest)) {
    const match = scanner.rest.match(/^an empty list of (values|conditions)\b/);
    if (!match) return null;
    scanner.skip(match[0].length);
    return [];
  }

  while (true) {
    const value = matchValue(scanner);
    if (!value) {
      // A list may also be given as bare numbers or quoted values.
      break;
    }
    values.push(value.value);
    scanner.skip(value.length);

    // Separators: a comma, or "and" before the last element.
    if (scanner.eat(',')) continue;
    if (scanner.eat(' and ')) continue;
    break;
  }

  if (values.length === 0) return null;
  return values;
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

/**
 * The connective that joins two conditions.
 *
 * `all` is "and", `any` is "or".
 */
type Connective = 'all' | 'any';

/**
 * Read one condition, with the connective that follows it.
 *
 * Handles the group forms §1.7 allows:
 *   "both ... and ...", "either ... or ...", "all of these: ...",
 *   "any one of these: ...", "three things: ..."
 */
/**
 * Read one condition.
 *
 * The condition may be a group or a leaf. The connective that follows it is
 * read by the caller, so that a sequence of conditions is always read the
 * same way whether it sits inside a group or at the top level.
 */
function parseCondition(scanner: Scanner, depth: number): Condition {
  if (depth > 5) {
    throw new CompilationError(undefined, 'condition nests too deeply');
  }

  // --- group forms ---------------------------------------------------------
  const group = matchGroup(scanner, depth);
  if (group) return group;

  // --- "it is not the case that ..." ---------------------------------------
  if (scanner.startsWith('it is not the case that')) {
    scanner.skip('it is not the case that'.length);
    return { not: parseCondition(scanner, depth + 1) };
  }

  // --- a leaf --------------------------------------------------------------
  const fact = matchFact(scanner);
  if (!fact) {
    throw new CompilationError(undefined, `cannot read a fact at "${scanner.rest.slice(0, 60)}"`);
  }
  if (process.env['NW_DEBUG_COMPILER']) {
    console.error(
      `[compiler] fact=${fact.keyword} matched ${fact.length} chars; next="${scanner.rest.slice(
        fact.length,
        fact.length + 30,
      )}"`,
    );
  }
  scanner.skip(fact.length);

  // A phrase may carry its own comparison.
  if (fact.comparison) {
    return {
      fact: fact.keyword,
      op: fact.comparison.op,
      value: fact.comparison.value,
    };
  }

  const comparison = matchComparison(scanner);
  if (!comparison) {
    // A boolean fact may be stated as a plain sentence, with no operator:
    // "it's a transfer to a payee they have never paid before".
    if (BOOLEAN_FACTS.has(fact.keyword)) {
      return { fact: fact.keyword, op: 'eq', value: true };
    }
    throw new CompilationError(
      undefined,
      `cannot read a comparison for "${fact.keyword}" at "${scanner.rest.slice(0, 40)}"`,
    );
  }

  if (!isKnownKeyword(fact.keyword)) {
    throw new CompilationError(undefined, `unknown keyword "${fact.keyword}"`);
  }

  const leaf: LeafCondition = {
    fact: fact.keyword,
    op: comparison.op,
    value: comparison.op === 'is_missing' ? undefined : comparison.value,
  };
  if (leaf.value === undefined) {
    delete leaf.value;
  }

  return leaf;
}

/**
 * Read a group of conditions.
 *
 * Returns null when the text does not start a group.
 */
function matchGroup(scanner: Scanner, depth: number): Condition | null {
  const rest = scanner.rest;

  // "either ... or ..." and "both ... and ..."
  if (rest.startsWith('either ') || rest.startsWith('both ')) {
    const isEither = rest.startsWith('either ');
    scanner.skip(isEither ? 'either '.length : 'both '.length);

    const children: Condition[] = [];
    const joinWord = isEither ? ' or ' : ' and ';

    while (true) {
      children.push(parseCondition(scanner, depth + 1));
      if (process.env['NW_DEBUG_COMPILER']) {
        console.error(`[compiler] group child, rest="${scanner.rest.slice(0, 30)}"`);
      }
      if (!scanner.eat(joinWord)) break;
      if (children.length >= 32) break;
    }

    return isEither ? { any: children } : { all: children };
  }

  // "all of these: ..." and "any one of these: ..."
  const listGroup = rest.match(/^(all of these|any one of these):\s*/);
  if (listGroup) {
    const isAny = listGroup[1] === 'any one of these';
    scanner.skip(listGroup[0].length);

    const children: Condition[] = [];
    while (true) {
      children.push(parseCondition(scanner, depth + 1));
      if (!eatListSeparator(scanner)) break;
      if (children.length >= 32) break;
    }

    return isAny ? { any: children } : { all: children };
  }

  // A spoken list: "three things: ...", "two things come together: ..."
  const spoken = rest.match(/^\w+\s+(things|things come together)\b[^:]*:\s*/);
  if (spoken) {
    scanner.skip(spoken[0].length);

    const children: Condition[] = [];
    while (true) {
      children.push(parseCondition(scanner, depth + 1));
      if (!eatListSeparator(scanner)) break;
      if (children.length >= 32) break;
    }

    return { all: children };
  }

  return null;
}

/** Read the connective that joins two conditions. */
function matchJoin(scanner: Scanner): Connective | null {
  // The desk may write ", and ..." or ", or ...".
  scanner.eat(',');
  scanner.eat(' ');
  if (scanner.eat('and ')) return 'all';
  if (scanner.eat('or ')) return 'any';
  return null;
}

/**
 * Eat the separator between two items of a spoken list.
 *
 * The desk writes ", ", ", and " or " and ", so the separator is read in
 * the longest form first.
 */
function eatListSeparator(scanner: Scanner): boolean {
  if (scanner.eat(', and ')) return true;
  if (scanner.eat(', or ')) return true;
  if (scanner.eat(' and ')) return true;
  if (scanner.eat(' or ')) return true;
  if (scanner.eat(', ')) return true;
  return false;
}

// ---------------------------------------------------------------------------
// The outcome
// ---------------------------------------------------------------------------

/** Find the decision word in the text. */
function matchDecision(
  text: string,
): { word: 'approve' | 'hold' | 'decline'; index: number; length: number } | null {
  let best: {
    word: 'approve' | 'hold' | 'decline';
    index: number;
    length: number;
  } | null = null;

  for (const [phrase, decision] of DECISION_WORDS) {
    const needle = normalise(phrase);
    const index = text.indexOf(needle);
    if (index < 0) continue;
    const word = decision.toLowerCase() as 'approve' | 'hold' | 'decline';
    if (!best || index < best.index) {
      best = { word, index, length: needle.length };
    }
  }

  return best;
}

/** Find the reason phrase in the text. */
function matchReason(text: string): { reason: string; index: number; phrase: string } | null {
  let best: { reason: string; index: number; phrase: string } | null = null;

  for (const [phrase, reason] of REASON_WORDS) {
    const needle = normalise(phrase);
    const index = text.indexOf(needle);
    if (index < 0) continue;
    if (!best || index < best.index) {
      best = { reason, index, phrase: needle };
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Compiling one rule
// ---------------------------------------------------------------------------

/**
 * Compile one rule's text.
 *
 * Throws a `CompilationError` when the text cannot be read exactly.
 */
export function compileRule(id: string, text: string): CompiledRule {
  const scanner = new Scanner(text);

  try {
    // The outcome may come first or last, in one sentence or two, and the
    // stop flag may be said anywhere ("Once that matches, don't check any
    // further rules"). So each part of the outcome is found where it is,
    // and every span it occupies is cut out of the condition.
    const decision = matchDecision(scanner.text);
    if (!decision) {
      throw new CompilationError(id, 'the rule does not say what to do');
    }

    const reason = matchReason(scanner.text);
    if (!reason) {
      throw new CompilationError(id, 'the rule does not say why');
    }

    const freezeAt = findFirst(scanner.text, FREEZE_WORDS);
    const stopAt = findFirst(scanner.text, STOP_WORDS);
    const continueAt = findFirst(scanner.text, CONTINUE_WORDS);

    if (!stopAt && !continueAt) {
      throw new CompilationError(id, 'the rule does not say whether to keep checking the rest');
    }

    // The outcome has two kinds of part: the decision, the reason and the
    // freeze flag say what to do, and the stop flag says whether to keep
    // checking. They do not have to sit next to each other: the outcome may
    // be said first and the stop flag last, with the condition in between.
    const contentSpans: Array<[number, number]> = [
      [decision.index, decision.index + decision.length],
      [reason.index, reason.index + reason.phrase.length],
    ];
    if (freezeAt) contentSpans.push([freezeAt[0], freezeAt[1]]);
    contentSpans.sort((a, b) => a[0] - b[0]);

    const flagSpans: Array<[number, number]> = [];
    if (stopAt) flagSpans.push([stopAt[0], stopAt[1]]);
    if (continueAt) flagSpans.push([continueAt[0], continueAt[1]]);
    flagSpans.sort((a, b) => a[0] - b[0]);

    const contentStart = contentSpans[0]![0];
    const contentEnd = contentSpans[contentSpans.length - 1]![1];

    // The text before the outcome. When the outcome is said last, this is
    // the condition.
    const head = scanner.text.slice(0, contentStart);

    // The text after the outcome, with the stop flag cut out of it. When the
    // outcome is said first, this is the condition.
    let tail = scanner.text.slice(contentEnd);
    const tailStart = contentEnd;
    for (const [start, end] of flagSpans) {
      const at = tail.indexOf(scanner.text.slice(start, end));
      if (at >= 0) {
        tail = tail.slice(0, at) + ' ' + tail.slice(at + (end - start));
      }
    }

    // The outcome is said last when there is something before it. Otherwise
    // it is said first and the condition follows it.
    //
    // The condition is read from the original text so that an open text
    // value keeps the case it was written in: "GROCERY".
    const conditionText =
      head.trim().length > 0
        ? scanner.originalSlice(0, contentStart)
        : scanner.originalSlice(tailStart, scanner.text.length);
    const condition = parseConditionText(conditionText, id);

    return {
      id,
      when: condition,
      then: {
        decision:
          decision.word === 'approve' ? 'APPROVE' : decision.word === 'hold' ? 'HOLD' : 'DECLINE',
        reason: reason.reason as RuleReason,
        freeze: freezeAt !== null,
      },
      stop: stopAt !== null,
    };
  } catch (err) {
    if (err instanceof CompilationError) {
      throw new CompilationError(id, err.message);
    }
    throw new CompilationError(id, `cannot compile the rule: ${String(err)}`);
  }
}

/** Find the first of the given phrases, returning its span. */
function findFirst(text: string, phrases: readonly string[]): [number, number] | null {
  let best: [number, number] | null = null;
  for (const phrase of phrases) {
    const needle = normalise(phrase);
    const index = text.indexOf(needle);
    if (index < 0) continue;
    if (best === null || index < best[0]) {
      // The span is measured on the normalised text, so the length is the
      // length of the normalised phrase.
      best = [index, index + needle.length];
    }
  }
  return best;
}

/** Parse the condition from its own slice of the text. */
function parseConditionText(text: string, id: string): Condition {
  const cleaned = tidy(stripOutcomeWords(text));

  if (cleaned.length === 0) {
    throw new CompilationError(id, 'the rule has no condition');
  }

  const scanner = new Scanner(cleaned);
  if (process.env['NW_DEBUG_COMPILER']) {
    console.error(`[compiler] condition text: ${JSON.stringify(cleaned)}`);
  }
  const condition = parseChainedConditions(scanner, 0);

  // Nothing may be left over: a part of the condition was not read.
  const leftover = scanner.rest.replace(/[\s,.]/g, '');
  if (leftover.length > 0) {
    throw new CompilationError(
      id,
      `could not read the end of the condition: "${scanner.rest.slice(0, 60)}" (text: "${cleaned.slice(0, 80)}")`,
    );
  }

  return condition;
}

/**
 * Read a chain of conditions joined by "and" and "or".
 *
 * The desk may say a condition as a plain sequence: "A, and B, and either C
 * or D". The chain becomes a tree of all and any, in the order it was said.
 */
function parseChainedConditions(scanner: Scanner, depth: number): Condition {
  // Read the conditions and the connective between each pair.
  const children: Condition[] = [parseCondition(scanner, depth)];
  const connectives: Connective[] = [];

  while (true) {
    const join = matchJoin(scanner);
    if (join === null) break;
    connectives.push(join);
    children.push(parseCondition(scanner, depth));
    if (children.length >= 32) break;
  }

  if (children.length === 1) {
    return children[0]!;
  }

  if (process.env['NW_DEBUG_COMPILER']) {
    console.error(`[compiler] connectives: ${JSON.stringify(connectives)}`);
  }

  // "or" binds tighter than "and", so "A and B or C" is "A and (B or C)".
  // The chain is grouped into runs of "or", and the runs are joined by "and".
  const groups: Condition[][] = [[children[0]!]];

  for (let index = 0; index < connectives.length; index += 1) {
    const connective = connectives[index]!;
    const child = children[index + 1]!;

    if (connective === 'any') {
      // An "or" joins the previous group, whatever it was.
      groups[groups.length - 1]!.push(child);
    } else {
      // An "and" starts a new group.
      groups.push([child]);
    }
  }

  // Each group of two or more "or" children becomes an any.
  const grouped: Condition[] = groups.map((group) =>
    group.length === 1 ? group[0]! : { any: group },
  );

  return grouped.length === 1 ? grouped[0]! : { all: grouped };
}

/**
 * Remove the words that introduce a condition, so the parser starts on the
 * fact itself.
 */
function stripOutcomeWords(text: string): string {
  return (
    text
      .replace(/^\s*(?:if|when|once|whenever)\s+/i, '')
      // "Once that matches, ..." closes a rule whose outcome was said first.
      .replace(/\bonce that matches\b\s*,?\s*/gi, ' ')
      // The stop and continue flags are part of the outcome, not the
      // condition, so they are cut out wherever they were said.
      .replace(/\b(?:do not|don't) check any further rules\b\s*\.?\s*/gi, ' ')
      .replace(/\bkeep checking the rest\b\s*\.?\s*/gi, ' ')
      // The connective that joined the outcome to the flag is not part of
      // the condition either.
      .replace(/[\s,]*(?:and|or)\s*$/gi, ' ')
      .replace(/\b(?:then|and then|so)\b\s*/gi, ' ')
      .replace(/\bwhen\s+(?:three|four|five|two)\s+things\b[^:]*:/gi, ' ')
      // Connective phrases the desk uses to chain conditions. These are
      // matched before the single words below, which they contain.
      .replace(/\bon top of (?:both|all|either) of (?:those|these)\b\s*/gi, ' ')
      .replace(/\bin addition to (?:both|all|either) of (?:those|these)\b\s*/gi, ' ')
      .replace(/\btogether with\b\s*/gi, ' ')
      // "both" on its own is only filler; "either" is kept, because it opens
      // a group of conditions.
      .replace(/\bboth\b\s*/gi, ' ')
      .trim()
  );
}

export { findNumbers, findQuotedValues };
