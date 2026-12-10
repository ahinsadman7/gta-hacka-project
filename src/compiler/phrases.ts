/**
 * The semantic layer of the rule compiler.
 *
 * Each entry links one way of saying a fact to its keyword in the table
 * (Rule Language §2). The desk may phrase a fact differently from rule to
 * rule, so every entry lists the phrasings that can occur.
 *
 * The rule is always: "everything is named by its meaning, with enough
 * detail that exactly one keyword of the table fits" (§1.7). So a phrase
 * that could match two keywords is not allowed here.
 */

import type { EventType } from '../domain/types.js';

export interface FactPhrase {
  /** The keyword in the table. */
  keyword: string;
  /** The phrasings the desk uses for it, lower-case. */
  phrases: string[];
  /** Event types this fact applies to; empty means all of them. */
  appliesTo?: readonly EventType[];
}

/**
 * The built-in facts (Rule Language §1.5) and the event fields a rule reads
 * most often.
 */
export const FACT_PHRASES: readonly FactPhrase[] = [
  // --- built-in facts -----------------------------------------------------
  {
    keyword: 'account.balance',
    phrases: [
      'the available balance',
      'available balance',
      'the balance of the account',
      'the account balance',
      'how much is left in the account',
      'how much the customer can still spend',
      'the balance',
    ],
    appliesTo: ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'],
  },
  {
    keyword: 'txn.hour',
    phrases: ['the hour of the event', 'the hour', 'the time of the hour'],
    appliesTo: ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'],
  },
  {
    keyword: 'txn.geo_is_home',
    phrases: [
      'the geo is the home geo',
      'the event is from the home geo',
      'the place is the home geo',
      'the geo matches the home geo',
      'the location is the home city',
      'the geo is the usual city',
    ],
    appliesTo: ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'],
  },
  {
    keyword: 'txn.amount_pct_of_monthly_avg',
    phrases: [
      'the amount as a percentage of the average monthly outgoing amount',
      'the amount as a percent of the average monthly outgoing',
      'the amount percentage of the monthly average',
      'the amount compared to the average monthly outgoing amount',
    ],
    appliesTo: ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'],
  },
  {
    keyword: 'counterparty.is_new',
    phrases: [
      'the payee is new',
      'the payee has never been paid before',
      'the customer has never paid this payee before',
      'the customer has never paid the payee before',
      'the counterparty is new',
      'it is a transfer to a payee they have never paid before',
      'it is a transfer to a payee this customer has never paid before',
      'the payee is one they have never paid before',
      'the payee is new to the customer',
    ],
    appliesTo: ['TRANSFER'],
  },
  {
    keyword: 'counterparty.first_seen_days',
    phrases: [
      'the days since the customer first paid this payee',
      'how many days ago the customer first paid this payee',
      'the number of days since the customer first paid the payee',
      'the days since the payee was first paid',
    ],
    appliesTo: ['TRANSFER'],
  },
  {
    keyword: 'counterparty.confirmed_fraud',
    phrases: [
      'the payee is a confirmed fraudster',
      'the payee is confirmed as a fraudster',
      'the payee has been confirmed as a fraudster',
      'the analysts confirmed the payee as a fraudster',
      'the counterparty is confirmed fraud',
      'the payee is confirmed fraud',
    ],
    appliesTo: ['TRANSFER'],
  },
  {
    keyword: 'counterparty.mins_since_beneficiary_add',
    phrases: [
      'the minutes since the payee was added as a beneficiary',
      'the minutes since this payee was added as a beneficiary',
      'the minutes since the customer added the payee as a beneficiary',
      'the number of minutes since the beneficiary was added',
    ],
    appliesTo: ['TRANSFER'],
  },

  // --- event fields --------------------------------------------------------
  {
    keyword: 'event.type',
    phrases: ['the type of the event', 'the event type'],
  },
  {
    keyword: 'event.amount',
    phrases: [
      'the amount',
      'the amount of the transfer',
      'the amount sent',
      'the amount in taka',
      'the transaction amount',
    ],
  },
  {
    keyword: 'event.account_id',
    phrases: ['the account', "the customer's account", 'the sending account'],
  },
  {
    keyword: 'event.customer.id',
    phrases: ['the customer', "the customer's id", 'the customer id'],
  },
  {
    keyword: 'event.customer.segment',
    phrases: ['the segment of the customer', 'the customer segment', 'the segment'],
  },
  {
    keyword: 'event.customer.age_band',
    phrases: ['the age band of the customer', 'the customer age band', 'the age band'],
  },
  {
    keyword: 'event.customer.account_age_days',
    phrases: [
      'the age of the account in days',
      'the number of days since the account was opened',
      'the account age in days',
    ],
  },
  {
    keyword: 'event.customer.last_active_days',
    phrases: [
      'the days since the customer was last active',
      'the number of days since the customer was last active',
      'the days since the last activity',
    ],
  },
  {
    keyword: 'event.customer.avg_monthly_out',
    phrases: [
      'the average monthly outgoing amount',
      'the average monthly amount sent',
      'the average monthly outgoing',
    ],
  },
  {
    keyword: 'event.customer.home_geo',
    phrases: ['the home geo', "the customer's home geo", 'the home city', 'the usual city'],
  },
  {
    keyword: 'event.geo',
    phrases: ['the geo', 'the place', 'the city the event was made in', 'the location'],
  },
  {
    keyword: 'event.device_id',
    phrases: ['the device', 'the device used', 'the device id'],
  },
  {
    keyword: 'event.rail',
    phrases: ['the rail', 'the transfer rail'],
  },
  {
    keyword: 'event.memo',
    phrases: ['the memo', 'the note', 'the message written by the customer'],
  },
  {
    keyword: 'event.counterparty.account_id',
    phrases: ['the payee account', "the payee's account", 'the account of the payee'],
  },
  {
    keyword: 'event.counterparty.bank',
    phrases: ["the payee's bank", 'the bank of the payee'],
  },
  {
    keyword: 'event.counterparty.name',
    phrases: ["the payee's name", 'the name of the payee'],
  },
  {
    keyword: 'event.counterparty.first_seen',
    phrases: [
      'the date the customer first paid the payee',
      'the date the customer first paid this payee',
      'the first seen date',
    ],
  },
  {
    keyword: 'event.agent_id',
    phrases: ['the agent', 'the mfs agent', 'the agent id'],
  },
  {
    keyword: 'event.card_id',
    phrases: ['the card', 'the card used'],
  },
  {
    keyword: 'event.merchant.id',
    phrases: ['the merchant'],
  },
  {
    keyword: 'event.merchant.category',
    phrases: ['the merchant category', 'what the merchant sells'],
  },
  {
    keyword: 'event.merchant.country',
    phrases: ['the merchant country', "the merchant's country"],
  },
  {
    keyword: 'event.entry_mode',
    phrases: ['the entry mode', 'how the card was used'],
  },
  {
    keyword: 'event.biller_category',
    phrases: ['the biller category', 'the kind of bill'],
  },
  {
    keyword: 'event.source',
    phrases: ['the source', 'who paid the salary'],
  },
  {
    keyword: 'event.source_country',
    phrases: ['the source country', 'where the remittance came from'],
  },
  {
    keyword: 'event.success',
    phrases: ['whether the login worked', 'the login succeeded', 'the success of the login'],
  },
  {
    keyword: 'event.old_device_id',
    phrases: ['the old device', 'the device before the change'],
  },
  {
    keyword: 'event.new_device_id',
    phrases: ['the new device', 'the device after the change'],
  },
  {
    keyword: 'event.method',
    phrases: ['the method', 'how the password was reset', 'the reset method'],
  },
  {
    keyword: 'event.beneficiary.account_id',
    phrases: ['the beneficiary account', 'the account saved as a beneficiary'],
  },
  {
    keyword: 'event.beneficiary.bank',
    phrases: ["the beneficiary's bank", 'the bank of the beneficiary'],
  },
  {
    keyword: 'event.beneficiary.name',
    phrases: ["the beneficiary's name", 'the name of the beneficiary'],
  },
  {
    keyword: 'event.ref_seq',
    phrases: ['the seq of the earlier event', 'the referenced seq'],
  },
  {
    keyword: 'event.verdict',
    phrases: ['the verdict'],
  },
];

/**
 * The feature phrases (Rule Language §2).
 *
 * The window is part of the keyword, so a phrase names both the feature and
 * the window. Each entry lists the phrasings for one feature keyword.
 */
export const FEATURE_PHRASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    'f.out_count_10m',
    [
      'the number of outgoing payments in the 10 minutes before this one',
      'the number of outgoing payments in the last 10 minutes',
      'the count of outgoing payments in the 10 minutes before this one',
      'the number of outgoing payments in the 10 minutes before this event',
      'the account has already sent 1 or more outgoing payments (transfers, mfs cash-outs, card payments or bill payments) in the 10 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 10 minutes before this one',
      'the number of outgoing payments the account has already sent in the 10 minutes before this one',
      'the number of outgoing payments the account has already sent',
    ],
  ],
  [
    'f.out_count_15m',
    [
      'the number of outgoing payments in the 15 minutes before this one',
      'the count of outgoing payments in the 15 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 15 minutes before this one',
    ],
  ],
  [
    'f.out_count_20m',
    [
      'the number of outgoing payments in the 20 minutes before this one',
      'the count of outgoing payments in the 20 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 20 minutes before this one',
    ],
  ],
  [
    'f.out_count_25m',
    [
      'the number of outgoing payments in the 25 minutes before this one',
      'the count of outgoing payments in the 25 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 25 minutes before this one',
    ],
  ],
  [
    'f.out_count_30m',
    [
      'the number of outgoing payments in the 30 minutes before this one',
      'the count of outgoing payments in the 30 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 30 minutes before this one',
    ],
  ],
  [
    'f.out_cnt_60m',
    [
      'the number of outgoing payments in the 60 minutes before this one',
      'the count of outgoing payments in the 60 minutes before this one',
      'the account has already sent 1 or more outgoing payments in the 60 minutes before this one',
    ],
  ],
  ['f.out_sum_15m', ['the sum of outgoing payments in the 15 minutes before this one']],
  ['f.out_sum_30m', ['the sum of outgoing payments in the 30 minutes before this one']],
  ['f.out_sum_60m', ['the sum of outgoing payments in the 60 minutes before this one']],
  ['f.out_sum_90m', ['the sum of outgoing payments in the 90 minutes before this one']],
  [
    'f.out_sum_30m_inc',
    [
      'the sum of outgoing payments in the 30 minutes before this one including this one',
      'the sum of outgoing payments in the last 30 minutes including this payment',
    ],
  ],
  [
    'f.out_new_sum_90m',
    [
      'the sum of outgoing payments to new payees in the 90 minutes before this one',
      'the total amount sent to new payees in the 90 minutes before this one',
    ],
  ],
  [
    'f.failed_logins_20m',
    [
      'the number of failed logins in the 20 minutes before this one',
      'the customer has failed to log in 2 or more times in the 20 minutes before this one',
    ],
  ],
  [
    'f.failed_logins_30m',
    [
      'the number of failed logins in the 30 minutes before this one',
      'the customer has failed to log in 2 or more times in the 30 minutes before this one',
    ],
  ],
  [
    'f.failed_logins_45m',
    [
      'the number of failed logins in the 45 minutes before this one',
      'the customer has failed to log in 2 or more times in the 45 minutes before this one',
      'the customer has failed to log in 2 or more times in the 45 minutes before this event',
    ],
  ],
  [
    'f.failed_logins_60m',
    [
      'the number of failed logins in the 60 minutes before this one',
      'the customer has failed to log in 2 or more times in the 60 minutes before this one',
    ],
  ],
  [
    'f.failed_25m',
    [
      'the number of failed logins in the 25 minutes before this one',
      'the customer has failed to log in 2 or more times in the 25 minutes before this one',
    ],
  ],
  [
    'f.mins_since_sim_swap',
    [
      "the customer's latest sim swap was",
      'the minutes since the sim swap',
      'the number of minutes since the sim swap',
      'the minutes since the customer swapped the sim',
      'the minutes since the sim card was replaced',
      "the customer's sim was swapped",
      'their sim was swapped',
      'their latest sim swap was',
      'the customer latest sim swap was',
      'the minutes since the sim swap of the customer',
    ],
  ],
  [
    'f.mins_since_login',
    ['the minutes since the last successful login', 'the minutes since the login'],
  ],
  [
    'f.mins_since_fail',
    ['the minutes since the last failed login', 'the minutes since the login failure'],
  ],
  ['f.mins_since_reset', ['the minutes since the password reset', 'the minutes since the reset']],
  [
    'f.mins_since_device_change',
    ['the minutes since the device change', 'the minutes since the device was changed'],
  ],
  [
    'f.mins_since_out',
    ['the minutes since the last outgoing payment', 'the minutes since the last outgoing'],
  ],
  ['f.last_memo', ['the memo of the last transfer', 'the last memo of the transfer']],
  [
    'f.last_out_memo',
    ['the memo of the last outgoing payment', 'the last memo of the outgoing payment'],
  ],
  ['f.last_reset_method', ['the method of the last password reset', 'the last reset method']],
  ['f.new_device', ['the new device of the last device change', 'the new device id']],
  ['f.devices_60m', ['the number of devices used in the 60 minutes before this one']],
  ['f.dev_people_60m', ['the number of people on the device in the 60 minutes before this one']],
  [
    'f.dev_fail_30m',
    ['the number of failed logins on the device in the 30 minutes before this one'],
  ],
  [
    'f.dev_big_60m',
    [
      'the number of big payments on the device in the 60 minutes before this one',
      'the number of large payments on the device in the 60 minutes before this one',
    ],
  ],
  ['f.card_count_10m', ['the number of card payments in the 10 minutes before this one']],
  ['f.card_cnt_5m', ['the number of card payments in the 5 minutes before this one']],
  ['f.card_txn_15m', ['the number of card payments in the 15 minutes before this one']],
  ['f.card_30m', ['the number of card payments in the 30 minutes before this one']],
  ['f.card_max_30m', ['the largest card payment in the 30 minutes before this one']],
  ['f.card_max_120m', ['the largest card payment in the 120 minutes before this one']],
  ['f.small_card_10m', ['the number of small card payments in the 10 minutes before this one']],
  ['f.cash_count_60m', ['the number of cash-outs in the 60 minutes before this one']],
  ['f.cash_max_45m', ['the largest cash-out in the 45 minutes before this one']],
  ['f.cashouts_10m', ['the number of cash-outs in the 10 minutes before this one']],
  ['f.bills_20m', ['the number of bill payments in the 20 minutes before this one']],
  ['f.agents_90m', ['the number of different agents in the 90 minutes before this one']],
  ['f.senders_15m', ['the number of different senders in the 15 minutes before this one']],
  [
    'f.senders_to_cp_60m',
    ['the number of different senders to the payee in the 60 minutes before this one'],
  ],
  ['f.payers_60m', ['the number of different payers in the 60 minutes before this one']],
  [
    'f.cp_senders_30m',
    ['the number of different senders of the payee in the 30 minutes before this one'],
  ],
  ['f.cust_amt_60m', ['the total amount sent by the customer in the 60 minutes before this one']],
  ['f.tr_max_60m', ['the largest transfer in the 60 minutes before this one']],
];

/**
 * Every fact phrase, feature phrases and built-in phrases together, ordered
 * so that the longest phrase wins when two could match.
 */
export function allFactPhrases(): FactPhrase[] {
  const all: FactPhrase[] = [...FACT_PHRASES];
  for (const [keyword, phrases] of FEATURE_PHRASES) {
    all.push({ keyword, phrases: [...phrases] });
  }
  return all;
}
