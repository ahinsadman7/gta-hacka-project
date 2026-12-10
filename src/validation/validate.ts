/**
 * Validation ladder (Problem Statement §8.4).
 *
 * The order of the checks matters: each invalid test event has exactly one
 * problem, so the first failing check decides the error code. The order below
 * follows the statement's own listing:
 *
 *   1. MALFORMED_JSON   the body is not a JSON object
 *   2. MISSING_FIELD    a required field is absent or null
 *   3. INVALID_FIELD    a field has the wrong type or an impossible value
 *   4. UNKNOWN_TYPE     type is not one of the event types
 *   5. UNKNOWN_SESSION  the session_id has had no SESSION_START
 *   6. UNKNOWN_ACCOUNT  a money event's account is not in config.accounts
 *
 * UNKNOWN_SESSION and UNKNOWN_ACCOUNT need session state, so they live in
 * `validateEvent` below and are reported through the returned error.
 */

import { ERROR_CODES, EVENT_TYPES } from '../domain/types.js';
import type { ApiError, ErrorCode, Event, EventType, RawEvent } from '../domain/types.js';

export class ValidationError extends Error {
  readonly code: ErrorCode;
  readonly status: 400;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.status = 400;
  }
}

function fail(code: ErrorCode, message: string): never {
  throw new ValidationError(code, message);
}

// ---------------------------------------------------------------------------
// Primitive checks
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/**
 * Timestamps are always YYYY-MM-DDTHH:MM:SS+06:00 (Problem Statement §7.2).
 *
 * We require the exact shape and a real calendar date, so a malformed
 * timestamp is INVALID_FIELD rather than a silently wrong instant.
 */
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+06:00$/;

export function isValidTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  const [datePart, timePart] = value.split('T');
  if (datePart === undefined || timePart === undefined) return false;

  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute, second] = timePart.split(':').map(Number);

  if (year === undefined || month === undefined || day === undefined) return false;
  if (hour === undefined || minute === undefined || second === undefined) return false;

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  const asDate = new Date(Date.UTC(year, month - 1, day));
  return (
    asDate.getUTCFullYear() === year &&
    asDate.getUTCMonth() === month - 1 &&
    asDate.getUTCDate() === day
  );
}

/** Parse a timestamp into epoch milliseconds, or null if it is not valid. */
export function parseTimestamp(value: string): number | null {
  if (!isValidTimestamp(value)) return null;
  return Date.parse(value);
}

// ---------------------------------------------------------------------------
// Field presence
// ---------------------------------------------------------------------------

/**
 * Required field: absent, null or undefined is MISSING_FIELD.
 *
 * A present value of the wrong type is INVALID_FIELD, not MISSING_FIELD.
 */
function requirePresent(raw: RawEvent, field: string, type: EventType): unknown {
  const value = raw[field as keyof RawEvent];
  if (value === undefined || value === null) {
    fail('MISSING_FIELD', `event ${type} is missing required field "${field}"`);
  }
  return value;
}

function requireString(raw: RawEvent, field: string, type: EventType): string {
  const value = requirePresent(raw, field, type);
  if (typeof value !== 'string') {
    fail('INVALID_FIELD', `field "${field}" must be a string`);
  }
  return value;
}

function requireBoolean(raw: RawEvent, field: string, type: EventType): boolean {
  const value = requirePresent(raw, field, type);
  if (typeof value !== 'boolean') {
    fail('INVALID_FIELD', `field "${field}" must be a boolean`);
  }
  return value;
}

/** A positive whole number (Problem Statement §7.4). */
function requirePositiveInteger(raw: RawEvent, field: string, type: EventType): number {
  const value = requirePresent(raw, field, type);
  if (!isInteger(value)) {
    fail('INVALID_FIELD', `field "${field}" must be an integer`);
  }
  if (value <= 0) {
    fail('INVALID_FIELD', `field "${field}" must be positive`);
  }
  return value;
}

/** A non-negative whole number, used for seq and similar counters. */
function requireNonNegativeInteger(raw: RawEvent, field: string, type: EventType): number {
  const value = requirePresent(raw, field, type);
  if (!isInteger(value)) {
    fail('INVALID_FIELD', `field "${field}" must be an integer`);
  }
  if (value < 0) {
    fail('INVALID_FIELD', `field "${field}" must not be negative`);
  }
  return value;
}

function requireEnum<T extends string>(
  raw: RawEvent,
  field: string,
  type: EventType,
  allowed: readonly T[],
): T {
  const value = requireString(raw, field, type);
  if (!allowed.includes(value as T)) {
    fail('INVALID_FIELD', `field "${field}" must be one of ${allowed.join(', ')}`);
  }
  return value as T;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'] as const;

const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'] as const;

function requireCustomer(raw: RawEvent, type: EventType): Event['customer'] {
  const value = requirePresent(raw, 'customer', type);
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "customer" must be an object');
  }

  const id = value['id'];
  if (id === undefined || id === null) {
    fail('MISSING_FIELD', 'customer is missing required field "id"');
  }
  if (typeof id !== 'string') {
    fail('INVALID_FIELD', 'customer.id must be a string');
  }

  const segment = value['segment'];
  if (segment === undefined || segment === null) {
    fail('MISSING_FIELD', 'customer is missing required field "segment"');
  }
  if (typeof segment !== 'string' || !SEGMENTS.includes(segment as never)) {
    fail('INVALID_FIELD', 'customer.segment must be one of ' + SEGMENTS.join(', '));
  }

  const ageBand = value['age_band'];
  if (ageBand === undefined || ageBand === null) {
    fail('MISSING_FIELD', 'customer is missing required field "age_band"');
  }
  if (typeof ageBand !== 'string' || !AGE_BANDS.includes(ageBand as never)) {
    fail('INVALID_FIELD', 'customer.age_band must be one of ' + AGE_BANDS.join(', '));
  }

  const accountAgeDays = value['account_age_days'];
  if (accountAgeDays === undefined || accountAgeDays === null) {
    fail('MISSING_FIELD', 'customer is missing required field "account_age_days"');
  }
  if (!isInteger(accountAgeDays) || accountAgeDays < 0) {
    fail('INVALID_FIELD', 'customer.account_age_days must be a non-negative integer');
  }

  const lastActiveDays = value['last_active_days'];
  if (lastActiveDays === undefined || lastActiveDays === null) {
    fail('MISSING_FIELD', 'customer is missing required field "last_active_days"');
  }
  if (!isInteger(lastActiveDays) || lastActiveDays < 0) {
    fail('INVALID_FIELD', 'customer.last_active_days must be a non-negative integer');
  }

  const avgMonthlyOut = value['avg_monthly_out'];
  if (avgMonthlyOut === undefined || avgMonthlyOut === null) {
    fail('MISSING_FIELD', 'customer is missing required field "avg_monthly_out"');
  }
  if (!isInteger(avgMonthlyOut) || avgMonthlyOut < 0) {
    fail('INVALID_FIELD', 'customer.avg_monthly_out must be a non-negative integer');
  }

  const homeGeo = value['home_geo'];
  if (homeGeo === undefined || homeGeo === null) {
    fail('MISSING_FIELD', 'customer is missing required field "home_geo"');
  }
  if (typeof homeGeo !== 'string') {
    fail('INVALID_FIELD', 'customer.home_geo must be a string');
  }

  return {
    id,
    segment: segment as (typeof SEGMENTS)[number],
    age_band: ageBand as (typeof AGE_BANDS)[number],
    account_age_days: accountAgeDays,
    last_active_days: lastActiveDays,
    avg_monthly_out: avgMonthlyOut,
    home_geo: homeGeo,
  };
}

function requireCounterparty(raw: RawEvent, type: EventType): Event['counterparty'] {
  const value = requirePresent(raw, 'counterparty', type);
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "counterparty" must be an object');
  }

  const accountId = value['account_id'];
  if (accountId === undefined || accountId === null) {
    fail('MISSING_FIELD', 'counterparty is missing required field "account_id"');
  }
  if (typeof accountId !== 'string') {
    fail('INVALID_FIELD', 'counterparty.account_id must be a string');
  }

  const bank = value['bank'];
  if (bank === undefined || bank === null) {
    fail('MISSING_FIELD', 'counterparty is missing required field "bank"');
  }
  if (typeof bank !== 'string') {
    fail('INVALID_FIELD', 'counterparty.bank must be a string');
  }

  const name = value['name'];
  if (name === undefined || name === null) {
    fail('MISSING_FIELD', 'counterparty is missing required field "name"');
  }
  if (typeof name !== 'string') {
    fail('INVALID_FIELD', 'counterparty.name must be a string');
  }

  // The key itself is required; its value may be null (Problem Statement §7.6).
  if (!('first_seen' in value)) {
    fail('MISSING_FIELD', 'counterparty is missing required field "first_seen"');
  }
  const firstSeen = value['first_seen'];
  if (firstSeen !== null && typeof firstSeen !== 'string') {
    fail('INVALID_FIELD', 'counterparty.first_seen must be a date string or null');
  }
  if (typeof firstSeen === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(firstSeen)) {
    fail('INVALID_FIELD', 'counterparty.first_seen must be YYYY-MM-DD');
  }

  return {
    account_id: accountId,
    bank,
    name,
    first_seen: firstSeen as string | null,
  };
}

function requireBeneficiary(raw: RawEvent, type: EventType): Event['beneficiary'] {
  const value = requirePresent(raw, 'beneficiary', type);
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "beneficiary" must be an object');
  }

  const accountId = value['account_id'];
  if (accountId === undefined || accountId === null) {
    fail('MISSING_FIELD', 'beneficiary is missing required field "account_id"');
  }
  if (typeof accountId !== 'string') {
    fail('INVALID_FIELD', 'beneficiary.account_id must be a string');
  }

  const bank = value['bank'];
  if (bank === undefined || bank === null) {
    fail('MISSING_FIELD', 'beneficiary is missing required field "bank"');
  }
  if (typeof bank !== 'string') {
    fail('INVALID_FIELD', 'beneficiary.bank must be a string');
  }

  const name = value['name'];
  if (name === undefined || name === null) {
    fail('MISSING_FIELD', 'beneficiary is missing required field "name"');
  }
  if (typeof name !== 'string') {
    fail('INVALID_FIELD', 'beneficiary.name must be a string');
  }

  return { account_id: accountId, bank, name };
}

function requireMerchant(raw: RawEvent, type: EventType): Event['merchant'] {
  const value = requirePresent(raw, 'merchant', type);
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "merchant" must be an object');
  }

  const id = value['id'];
  if (id === undefined || id === null) {
    fail('MISSING_FIELD', 'merchant is missing required field "id"');
  }
  if (typeof id !== 'string') {
    fail('INVALID_FIELD', 'merchant.id must be a string');
  }

  const category = value['category'];
  if (category === undefined || category === null) {
    fail('MISSING_FIELD', 'merchant is missing required field "category"');
  }
  if (typeof category !== 'string') {
    fail('INVALID_FIELD', 'merchant.category must be a string');
  }

  const country = value['country'];
  if (country === undefined || country === null) {
    fail('MISSING_FIELD', 'merchant is missing required field "country"');
  }
  if (typeof country !== 'string') {
    fail('INVALID_FIELD', 'merchant.country must be a string');
  }

  return { id, category, country };
}

// ---------------------------------------------------------------------------
// The ladder
// ---------------------------------------------------------------------------

/** Fields required by each event type (Problem Statement §7.3). */
export type RequiredField =
  | 'customer'
  | 'account_id'
  | 'amount'
  | 'rail'
  | 'device_id'
  | 'geo'
  | 'memo'
  | 'agent_id'
  | 'card_id'
  | 'merchant'
  | 'entry_mode'
  | 'biller_category'
  | 'source'
  | 'source_country'
  | 'success'
  | 'old_device_id'
  | 'new_device_id'
  | 'method'
  | 'ref_seq'
  | 'verdict'
  | 'counterparty'
  | 'beneficiary'
  | 'config'
  | 'rules';

/**
 * Which fields each event type requires.
 *
 * `memo` is optional everywhere: it may be absent or null.
 */
export const REQUIRED_FIELDS: Record<EventType, readonly RequiredField[]> = {
  LOGIN: ['customer', 'device_id', 'geo', 'success'],
  DEVICE_CHANGE: ['customer', 'old_device_id', 'new_device_id'],
  SIM_SWAP: ['customer'],
  PASSWORD_RESET: ['customer', 'device_id', 'method'],
  BENEFICIARY_ADD: ['customer', 'beneficiary'],
  TRANSFER: ['customer', 'account_id', 'amount', 'rail', 'device_id', 'geo', 'counterparty'],
  MFS_CASHOUT: ['customer', 'account_id', 'amount', 'agent_id', 'geo'],
  CARD_TXN: ['customer', 'account_id', 'amount', 'card_id', 'merchant', 'entry_mode'],
  BILL_PAY: ['customer', 'account_id', 'amount', 'biller_category'],
  SALARY_CREDIT: ['customer', 'account_id', 'amount', 'source'],
  REMITTANCE_IN: ['customer', 'account_id', 'amount', 'source_country'],
  ANALYST_VERDICT: ['ref_seq', 'verdict'],
  RULES_UPDATE: ['rules'],
  SESSION_END: [],
  SESSION_START: ['config'],
};

const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'] as const;
const ENTRY_MODES = ['ONLINE', 'POS'] as const;
const VERDICTS = ['FRAUD', 'LEGIT'] as const;

/**
 * Validate the envelope and the per-type fields of an event.
 *
 * Throws a `ValidationError` carrying the graded error code. This function
 * never touches session state, so it is safe to call before any lookup.
 */
export function validateEvent(raw: unknown): Event {
  if (!isPlainObject(raw)) {
    fail('MALFORMED_JSON', 'request body must be a JSON object');
  }
  const event = raw as RawEvent;

  // --- envelope -----------------------------------------------------------
  const sessionId = requireString(event, 'session_id', 'SESSION_START');
  const seq = requireNonNegativeInteger(event, 'seq', 'SESSION_START');
  const typeRaw = requirePresent(event, 'type', 'SESSION_START');
  if (typeof typeRaw !== 'string') {
    fail('INVALID_FIELD', 'field "type" must be a string');
  }
  if (!(EVENT_TYPES as readonly string[]).includes(typeRaw)) {
    fail('UNKNOWN_TYPE', `unknown event type "${typeRaw}"`);
  }
  const type = typeRaw as EventType;

  const ts = requireString(event, 'ts', type);
  if (!isValidTimestamp(ts)) {
    fail('INVALID_FIELD', 'field "ts" must be YYYY-MM-DDTHH:MM:SS+06:00');
  }
  const receivedAt = requireString(event, 'received_at', type);
  if (!isValidTimestamp(receivedAt)) {
    fail('INVALID_FIELD', 'field "received_at" must be YYYY-MM-DDTHH:MM:SS+06:00');
  }

  // --- per-type fields ----------------------------------------------------
  const result: Event = { session_id: sessionId, seq, type, ts, received_at: receivedAt };

  switch (type) {
    case 'SESSION_START': {
      result.config = requireSessionConfig(event, type);
      break;
    }
    case 'RULES_UPDATE': {
      result.rules = requireRawRuleset(event, type);
      break;
    }
    case 'LOGIN': {
      result.customer = requireCustomer(event, type);
      result.device_id = requireString(event, 'device_id', type);
      result.geo = requireString(event, 'geo', type);
      result.success = requireBoolean(event, 'success', type);
      break;
    }
    case 'DEVICE_CHANGE': {
      result.customer = requireCustomer(event, type);
      result.old_device_id = requireString(event, 'old_device_id', type);
      result.new_device_id = requireString(event, 'new_device_id', type);
      break;
    }
    case 'SIM_SWAP': {
      result.customer = requireCustomer(event, type);
      break;
    }
    case 'PASSWORD_RESET': {
      result.customer = requireCustomer(event, type);
      result.device_id = requireString(event, 'device_id', type);
      result.method = requireString(event, 'method', type);
      break;
    }
    case 'BENEFICIARY_ADD': {
      result.customer = requireCustomer(event, type);
      result.beneficiary = requireBeneficiary(event, type);
      break;
    }
    case 'TRANSFER': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.rail = requireEnum(event, 'rail', type, RAILS);
      result.device_id = requireString(event, 'device_id', type);
      result.geo = requireString(event, 'geo', type);
      result.counterparty = requireCounterparty(event, type);
      result.memo = optionalMemo(event);
      break;
    }
    case 'MFS_CASHOUT': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.agent_id = requireString(event, 'agent_id', type);
      result.geo = requireString(event, 'geo', type);
      result.memo = optionalMemo(event);
      break;
    }
    case 'CARD_TXN': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.card_id = requireString(event, 'card_id', type);
      result.merchant = requireMerchant(event, type);
      result.entry_mode = requireEnum(event, 'entry_mode', type, ENTRY_MODES);
      break;
    }
    case 'BILL_PAY': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.biller_category = requireString(event, 'biller_category', type);
      break;
    }
    case 'SALARY_CREDIT': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.source = requireString(event, 'source', type);
      break;
    }
    case 'REMITTANCE_IN': {
      result.customer = requireCustomer(event, type);
      result.account_id = requireString(event, 'account_id', type);
      result.amount = requirePositiveInteger(event, 'amount', type);
      result.source_country = requireString(event, 'source_country', type);
      break;
    }
    case 'ANALYST_VERDICT': {
      result.ref_seq = requireNonNegativeInteger(event, 'ref_seq', type);
      result.verdict = requireEnum(event, 'verdict', type, VERDICTS);
      break;
    }
    case 'SESSION_END':
      break;
  }

  return result;
}

/** `memo` may be absent or null (Problem Statement §7.3). */
function optionalMemo(event: RawEvent): string | null | undefined {
  const value = event.memo;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    fail('INVALID_FIELD', 'field "memo" must be a string or null');
  }
  return value;
}

function requireSessionConfig(event: RawEvent, type: EventType): Event['config'] {
  const value = requirePresent(event, 'config', type);
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "config" must be an object');
  }

  const nightStart = value['night_start'];
  if (nightStart === undefined || nightStart === null) {
    fail('MISSING_FIELD', 'config is missing required field "night_start"');
  }
  if (!isValidTimestamp(nightStart)) {
    fail('INVALID_FIELD', 'config.night_start must be YYYY-MM-DDTHH:MM:SS+06:00');
  }

  const nightEnd = value['night_end'];
  if (nightEnd === undefined || nightEnd === null) {
    fail('MISSING_FIELD', 'config is missing required field "night_end"');
  }
  if (!isValidTimestamp(nightEnd)) {
    fail('INVALID_FIELD', 'config.night_end must be YYYY-MM-DDTHH:MM:SS+06:00');
  }

  const holdCapacity = value['hold_capacity_per_hour'];
  if (holdCapacity === undefined || holdCapacity === null) {
    fail('MISSING_FIELD', 'config is missing required field "hold_capacity_per_hour"');
  }
  if (!isInteger(holdCapacity) || holdCapacity < 0) {
    fail('INVALID_FIELD', 'config.hold_capacity_per_hour must be a non-negative integer');
  }

  const gapTimeout = value['gap_timeout_ms'];
  if (gapTimeout === undefined || gapTimeout === null) {
    fail('MISSING_FIELD', 'config is missing required field "gap_timeout_ms"');
  }
  if (!isInteger(gapTimeout) || gapTimeout < 0) {
    fail('INVALID_FIELD', 'config.gap_timeout_ms must be a non-negative integer');
  }

  const accounts = value['accounts'];
  if (accounts === undefined || accounts === null) {
    fail('MISSING_FIELD', 'config is missing required field "accounts"');
  }
  if (!Array.isArray(accounts)) {
    fail('INVALID_FIELD', 'config.accounts must be an array');
  }
  const parsedAccounts = accounts.map((entry, index) => {
    if (!isPlainObject(entry)) {
      fail('INVALID_FIELD', `config.accounts[${index}] must be an object`);
    }
    const accountId = entry['account_id'];
    if (accountId === undefined || accountId === null) {
      fail('MISSING_FIELD', `config.accounts[${index}] is missing "account_id"`);
    }
    if (typeof accountId !== 'string') {
      fail('INVALID_FIELD', `config.accounts[${index}].account_id must be a string`);
    }
    const customerId = entry['customer_id'];
    if (customerId === undefined || customerId === null) {
      fail('MISSING_FIELD', `config.accounts[${index}] is missing "customer_id"`);
    }
    if (typeof customerId !== 'string') {
      fail('INVALID_FIELD', `config.accounts[${index}].customer_id must be a string`);
    }
    const balance = entry['balance'];
    if (balance === undefined || balance === null) {
      fail('MISSING_FIELD', `config.accounts[${index}] is missing "balance"`);
    }
    if (!isInteger(balance) || balance < 0) {
      fail('INVALID_FIELD', `config.accounts[${index}].balance must be a non-negative integer`);
    }
    return { account_id: accountId, customer_id: customerId, balance };
  });

  const rules = value['rules'];
  if (rules === undefined || rules === null) {
    fail('MISSING_FIELD', 'config is missing required field "rules"');
  }

  return {
    night_start: nightStart,
    night_end: nightEnd,
    hold_capacity_per_hour: holdCapacity,
    gap_timeout_ms: gapTimeout,
    accounts: parsedAccounts,
    rules: requireRawRulesetObject(rules, type),
  };
}

function requireRawRuleset(event: RawEvent, type: EventType): NonNullable<Event['rules']> {
  const value = requirePresent(event, 'rules', type);
  return requireRawRulesetObject(value, type);
}

function requireRawRulesetObject(value: unknown, _type: EventType): NonNullable<Event['rules']> {
  if (!isPlainObject(value)) {
    fail('INVALID_FIELD', 'field "rules" must be an object');
  }
  const version = value['version'];
  if (version === undefined || version === null) {
    fail('MISSING_FIELD', 'rules is missing required field "version"');
  }
  if (typeof version !== 'string') {
    fail('INVALID_FIELD', 'rules.version must be a string');
  }

  const defaultValue = value['default'];
  if (defaultValue === undefined || defaultValue === null) {
    fail('MISSING_FIELD', 'rules is missing required field "default"');
  }
  if (!isPlainObject(defaultValue)) {
    fail('INVALID_FIELD', 'rules.default must be an object');
  }
  const defaultDecision = defaultValue['decision'];
  if (defaultDecision === undefined || defaultDecision === null) {
    fail('MISSING_FIELD', 'rules.default is missing required field "decision"');
  }
  if (!['APPROVE', 'HOLD', 'DECLINE'].includes(String(defaultDecision))) {
    fail('INVALID_FIELD', 'rules.default.decision must be APPROVE, HOLD or DECLINE');
  }
  const defaultReason = defaultValue['reason'];
  if (defaultReason === undefined || defaultReason === null) {
    fail('MISSING_FIELD', 'rules.default is missing required field "reason"');
  }
  if (typeof defaultReason !== 'string') {
    fail('INVALID_FIELD', 'rules.default.reason must be a string');
  }

  const rules = value['rules'];
  if (rules === undefined || rules === null) {
    fail('MISSING_FIELD', 'rules is missing required field "rules"');
  }
  if (!Array.isArray(rules)) {
    fail('INVALID_FIELD', 'rules.rules must be an array');
  }

  return {
    version,
    default: {
      decision: defaultDecision as 'APPROVE' | 'HOLD' | 'DECLINE',
      reason: defaultReason as never,
    },
    rules: rules.map((entry, index) => {
      if (!isPlainObject(entry)) {
        fail('INVALID_FIELD', `rules.rules[${index}] must be an object`);
      }
      const id = entry['id'];
      if (id === undefined || id === null) {
        fail('MISSING_FIELD', `rules.rules[${index}] is missing "id"`);
      }
      if (typeof id !== 'string') {
        fail('INVALID_FIELD', `rules.rules[${index}].id must be a string`);
      }
      const priority = entry['priority'];
      if (priority === undefined || priority === null) {
        fail('MISSING_FIELD', `rules.rules[${index}] is missing "priority"`);
      }
      if (!isInteger(priority)) {
        fail('INVALID_FIELD', `rules.rules[${index}].priority must be an integer`);
      }
      const enabled = entry['enabled'];
      if (enabled === undefined || enabled === null) {
        fail('MISSING_FIELD', `rules.rules[${index}] is missing "enabled"`);
      }
      if (typeof enabled !== 'boolean') {
        fail('INVALID_FIELD', `rules.rules[${index}].enabled must be a boolean`);
      }
      const text = entry['text'];
      if (text === undefined || text === null) {
        fail('MISSING_FIELD', `rules.rules[${index}] is missing "text"`);
      }
      if (typeof text !== 'string') {
        fail('INVALID_FIELD', `rules.rules[${index}].text must be a string`);
      }
      return { id, priority, enabled, text };
    }),
  };
}

/** Convert a thrown validation error into the graded error body. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ValidationError) {
    return { error: err.code };
  }
  return { error: 'MALFORMED_JSON' };
}

export { ERROR_CODES };
