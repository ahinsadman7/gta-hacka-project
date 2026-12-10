/**
 * The event fields a rule can read (Rule Language §2, "Event fields").
 *
 * A field the event does not have is missing. Nothing here is invented: a
 * field that is not on the event reads as missing, never as a default.
 */

import type { Event } from '../domain/types.js';

/** Read a dotted path out of the event, or undefined when it is not there. */
function readPath(event: Event, path: readonly string[]): unknown {
  let current: unknown = event;
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
    if (current === undefined) return undefined;
  }
  return current;
}

/** The path of every event field keyword, in the order the table lists them. */
export const EVENT_FIELD_PATHS: Readonly<Record<string, readonly string[]>> = {
  'event.type': ['type'],
  'event.amount': ['amount'],
  'event.account_id': ['account_id'],
  'event.customer.id': ['customer', 'id'],
  'event.customer.segment': ['customer', 'segment'],
  'event.customer.age_band': ['customer', 'age_band'],
  'event.customer.account_age_days': ['customer', 'account_age_days'],
  'event.customer.last_active_days': ['customer', 'last_active_days'],
  'event.customer.avg_monthly_out': ['customer', 'avg_monthly_out'],
  'event.customer.home_geo': ['customer', 'home_geo'],
  'event.geo': ['geo'],
  'event.device_id': ['device_id'],
  'event.rail': ['rail'],
  'event.memo': ['memo'],
  'event.counterparty.account_id': ['counterparty', 'account_id'],
  'event.counterparty.bank': ['counterparty', 'bank'],
  'event.counterparty.name': ['counterparty', 'name'],
  'event.counterparty.first_seen': ['counterparty', 'first_seen'],
  'event.agent_id': ['agent_id'],
  'event.card_id': ['card_id'],
  'event.merchant.id': ['merchant', 'id'],
  'event.merchant.category': ['merchant', 'category'],
  'event.merchant.country': ['merchant', 'country'],
  'event.entry_mode': ['entry_mode'],
  'event.biller_category': ['biller_category'],
  'event.source': ['source'],
  'event.source_country': ['source_country'],
  'event.success': ['success'],
  'event.old_device_id': ['old_device_id'],
  'event.new_device_id': ['new_device_id'],
  'event.method': ['method'],
  'event.beneficiary.account_id': ['beneficiary', 'account_id'],
  'event.beneficiary.bank': ['beneficiary', 'bank'],
  'event.beneficiary.name': ['beneficiary', 'name'],
  'event.ref_seq': ['ref_seq'],
  'event.verdict': ['verdict'],
};

/**
 * Read one event field.
 *
 * Returns undefined when the event does not carry the field, which is how
 * "missing" is represented everywhere else.
 */
export function readEventField(event: Event, keyword: string): unknown {
  const path = EVENT_FIELD_PATHS[keyword];
  if (!path) return undefined;
  return readPath(event, path);
}
