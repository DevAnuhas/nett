/**
 * A story timeline: statement rows per bank, SMS and facts, in the order events were written.
 * Balances are never stored here; the statement writers compute them from the opening balance,
 * so every generated file is self-consistent by construction.
 */
import { parseAmount } from '../../../packages/core/src/money.ts';
import type { Minor } from '../../../packages/core/src/types.ts';
import type { LocalDateTime } from '../../../packages/core/src/parsers/shared/dates.ts';
import {
  instantToLocal,
  localToIso,
  parseIsoInstant,
} from '../../../packages/core/src/parsers/shared/dates.ts';
import type { Bank, Fact, LocalStamp, RowRecord, SmsRecord } from './model.ts';
import { TIME_ZONE } from './model.ts';

/** 'Rs 1,250.00' style text -> minor units (LKR unless another currency is given). */
export function minor(text: string, currency = 'LKR'): Minor {
  return parseAmount(text, currency);
}

export function toLocal(at: LocalStamp): LocalDateTime {
  const [year, month, day] = at.date.split('-').map(Number);
  const [hour, minute, second] = at.time.split(':').map(Number);
  return {
    year: year ?? 0,
    month: month ?? 0,
    day: day ?? 0,
    hour: hour ?? 0,
    minute: minute ?? 0,
    second: second ?? 0,
  };
}

/** Owner-local stamp + seconds -> ISO 8601 in Asia/Colombo. */
export function isoAfter(at: LocalStamp, seconds: number): string {
  const base = parseIsoInstant(localToIso(toLocal(at), TIME_ZONE));
  if (base === null) throw new Error(`bad stamp ${at.date} ${at.time}`);
  return localToIso(instantToLocal(base + seconds * 1000, TIME_ZONE), TIME_ZONE);
}

/** Owner-local stamp + minutes, as a stamp. */
export function stampAfter(at: LocalStamp, minutes: number): LocalStamp {
  const iso = isoAfter(at, minutes * 60);
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

export interface RowSpec {
  bank: Bank;
  txnDate: string;
  valueDate?: string;
  description: string;
  amount: Minor;
}

export class Timeline {
  readonly name: string;
  readonly openings: Record<Bank, Minor>;
  readonly rows: RowRecord[] = [];
  readonly sms: SmsRecord[] = [];
  readonly facts: Fact[] = [];
  private counter = 0;

  constructor(name: string, openings: Record<Bank, Minor>) {
    this.name = name;
    this.openings = openings;
  }

  id(prefix: string): string {
    this.counter += 1;
    return `${prefix}${this.counter}`;
  }

  row(spec: RowSpec): string {
    if (spec.amount === 0) throw new Error(`zero-amount row: ${spec.description}`);
    const id = this.id('row');
    this.rows.push({ id, ...spec, order: this.counter });
    return id;
  }

  message(sender: string, text: string, receivedAt: string): string {
    const id = this.id('sms');
    this.sms.push({ id, sender, text, receivedAt, order: this.counter });
    return id;
  }

  fact(f: Fact): string {
    this.facts.push(f);
    return f.id;
  }

  rowById(id: string): RowRecord {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw new Error(`unknown row ${id}`);
    return row;
  }

  smsById(id: string): SmsRecord {
    const sms = this.sms.find((s) => s.id === id);
    if (!sms) throw new Error(`unknown sms ${id}`);
    return sms;
  }

  /** Rows of one bank in statement order: by date, then by the order they were written. */
  rowsOf(bank: Bank, from: string, to: string): RowRecord[] {
    return this.rows
      .filter((r) => r.bank === bank && r.txnDate >= from && r.txnDate <= to)
      .toSorted((a, b) => (a.txnDate === b.txnDate ? a.order - b.order : a.txnDate.localeCompare(b.txnDate)));
  }

  /** Balance of a bank before `date` (opening + every earlier row). */
  balanceBefore(bank: Bank, date: string): Minor {
    return this.rows
      .filter((r) => r.bank === bank && r.txnDate < date)
      .reduce((sum, r) => sum + r.amount, this.openings[bank]);
  }

  /** SMS received in [from, to] (owner-local dates), in receive order. */
  smsBetween(from: string, to: string): SmsRecord[] {
    return this.sms
      .filter((s) => s.receivedAt.slice(0, 10) >= from && s.receivedAt.slice(0, 10) <= to)
      .toSorted((a, b) =>
        a.receivedAt === b.receivedAt ? a.order - b.order : a.receivedAt.localeCompare(b.receivedAt),
      );
  }
}
