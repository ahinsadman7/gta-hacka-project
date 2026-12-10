/**
 * Domain types for Night Watch.
 *
 * These mirror the Problem Statement (§7, §8) and the Rule Language (§1, §2)
 * exactly. Anything not described there is intentionally absent, so the
 * compiler and the engine can never read a field the bank did not publish.
 */

// ---------------------------------------------------------------------------
// Enumerations (Problem Statement §7.4, §8.2)
// ---------------------------------------------------------------------------

export const EVENT_TYPES = [
  'LOGIN',
  'DEVICE_CHANGE',
  'SIM_SWAP',
  'PASSWORD_RESET',
  'BENEFICIARY_ADD',
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
  'SALARY_CREDIT',
  'REMITTANCE_IN',
  'ANALYST_VERDICT',
  'RULES_UPDATE',
  'SESSION_END',
  'SESSION_START',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'] as const;
export type Rail = (typeof RAILS)[number];

export const SEGMENTS = [
  'STUDENT',
  'SALARIED',
  'BUSINESS',
  'ELDERLY',
  'EXPAT_FAMILY',
  'GENERAL',
] as const;
export type Segment = (typeof SEGMENTS)[number];

export const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export const ENTRY_MODES = ['ONLINE', 'POS'] as const;
export type EntryMode = (typeof ENTRY_MODES)[number];

export const VERDICTS = ['FRAUD', 'LEGIT'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const DECISIONS = ['APPROVE', 'HOLD', 'DECLINE'] as const;
/** `ACK` is a response decision, never a rule outcome (Rule Language §1.2). */
export type RuleDecision = (typeof DECISIONS)[number];
export type ResponseDecision = RuleDecision | 'ACK';

export const FRAUD_REASONS = [
  'ACCOUNT_TAKEOVER',
  'MULE_ACTIVITY',
  'SOCIAL_ENGINEERING_SCAM',
  'CARD_TESTING',
  'DORMANT_REACTIVATION',
] as const;
export type FraudReason = (typeof FRAUD_REASONS)[number];

/** Reason of a rule outcome: a fraud family, or NONE (Rule Language §1.2). */
export type RuleReason = FraudReason | 'NONE';

export const SYSTEM_REASONS = [
  'ACCOUNT_FROZEN',
  'INSUFFICIENT_FUNDS',
  'HOLD_CAPACITY_EXCEEDED',
] as const;
export type SystemReason = (typeof SYSTEM_REASONS)[number];

export type ReasonCode = RuleReason | SystemReason;

// ---------------------------------------------------------------------------
// Request payload blocks (Problem Statement §7.5 – §7.7)
// ---------------------------------------------------------------------------

export interface Customer {
  id: string;
  segment: Segment;
  age_band: AgeBand;
  account_age_days: number;
  last_active_days: number;
  avg_monthly_out: number;
  home_geo: string;
}

export interface Counterparty {
  account_id: string;
  bank: string;
  name: string;
  first_seen: string | null;
}

export interface Beneficiary {
  account_id: string;
  bank: string;
  name: string;
}

export interface Merchant {
  id: string;
  category: string;
  country: string;
}

export interface AccountOpening {
  account_id: string;
  customer_id: string;
  balance: number;
}

// ---------------------------------------------------------------------------
// Ruleset as received (Rule Language §1.1) and as compiled (§1.1)
// ---------------------------------------------------------------------------

export interface RawRule {
  id: string;
  priority: number;
  enabled: boolean;
  text: string;
}

export interface RawRuleset {
  version: string;
  default: { decision: RuleDecision; reason: RuleReason };
  rules: RawRule[];
}

export const OPERATORS = [
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'contains_any',
  'is_missing',
] as const;
export type Operator = (typeof OPERATORS)[number];

/** A value a condition can compare against. */
export type ConditionValue = string | number | boolean | null;

/** A leaf comparison. `value` is absent only for `is_missing`. */
export interface LeafCondition {
  fact: string;
  op: Operator;
  value?: ConditionValue | ConditionValue[];
}

export interface AllCondition {
  all: Condition[];
}
export interface AnyCondition {
  any: Condition[];
}
export interface NotCondition {
  not: Condition;
}

export type Condition = LeafCondition | AllCondition | AnyCondition | NotCondition;

export interface CompiledRule {
  id: string;
  when: Condition;
  then: {
    decision: RuleDecision;
    reason: RuleReason;
    freeze: boolean;
  };
  stop: boolean;
}

export interface CompiledRuleset {
  version: string;
  default: { decision: RuleDecision; reason: RuleReason };
  rules: CompiledRule[];
}

// ---------------------------------------------------------------------------
// Event envelope and per-type fields (Problem Statement §7.2, §7.3)
// ---------------------------------------------------------------------------

export interface SessionConfig {
  night_start: string;
  night_end: string;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  accounts: AccountOpening[];
  rules: RawRuleset;
}

/**
 * A received event, before validation.
 *
 * Every field beyond the envelope is optional here: validation decides which
 * are required for the given `type`.
 */
export interface RawEvent {
  session_id?: unknown;
  seq?: unknown;
  type?: unknown;
  ts?: unknown;
  received_at?: unknown;

  customer?: unknown;
  account_id?: unknown;
  amount?: unknown;
  rail?: unknown;
  device_id?: unknown;
  geo?: unknown;
  memo?: unknown;
  agent_id?: unknown;
  card_id?: unknown;
  merchant?: unknown;
  entry_mode?: unknown;
  biller_category?: unknown;
  source?: unknown;
  source_country?: unknown;
  success?: unknown;
  old_device_id?: unknown;
  new_device_id?: unknown;
  method?: unknown;
  ref_seq?: unknown;
  verdict?: unknown;
  counterparty?: unknown;
  beneficiary?: unknown;
  config?: unknown;
  rules?: unknown;
}

/** A validated event, narrowed to its type. */
export interface Event {
  session_id: string;
  seq: number;
  type: EventType;
  ts: string;
  received_at: string;

  customer?: Customer;
  account_id?: string;
  amount?: number;
  rail?: Rail;
  device_id?: string;
  geo?: string;
  memo?: string | null;
  agent_id?: string;
  card_id?: string;
  merchant?: Merchant;
  entry_mode?: EntryMode;
  biller_category?: string;
  source?: string;
  source_country?: string;
  success?: boolean;
  old_device_id?: string;
  new_device_id?: string;
  method?: string;
  ref_seq?: number;
  verdict?: Verdict;
  counterparty?: Counterparty;
  beneficiary?: Beneficiary;
  config?: SessionConfig;
  rules?: RawRuleset;
}

// ---------------------------------------------------------------------------
// Response (Problem Statement §8)
// ---------------------------------------------------------------------------

export interface FreezeAction {
  type: 'FREEZE';
  account_id: string;
}

export interface DecisionResponse {
  decision: ResponseDecision;
  reason_codes: ReasonCode[];
  matched_rules: string[];
  actions: FreezeAction[];
  balance_after?: number | null;
  facts?: Record<string, unknown>;
  explanation?: string;
}

/** The exact body of a non-money event (Problem Statement §8.2). */
export interface AckResponse {
  decision: 'ACK';
  reason_codes: ['NONE'];
  matched_rules: string[];
  actions: FreezeAction[];
}

// ---------------------------------------------------------------------------
// Errors (Problem Statement §8.4)
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  'MALFORMED_JSON',
  'MISSING_FIELD',
  'INVALID_FIELD',
  'UNKNOWN_TYPE',
  'UNKNOWN_SESSION',
  'UNKNOWN_ACCOUNT',
  'PAYLOAD_MISMATCH',
  'STALE_SEQ',
  'COMPILATION_FAILED',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiError {
  error: ErrorCode;
}
