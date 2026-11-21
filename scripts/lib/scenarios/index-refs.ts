/** Cross-scenario lookups: where each row and SMS of a story lands, and which scenario raises each fact. */
import type { Fact, RowRef, SmsRecord, SmsRef } from './model.ts';
import type { SlicedScenario } from './slice.ts';

export interface Refs {
  sc: SlicedScenario;
  /** Scenarios of the same story that carry SMS (the "primary" scenarios), in definition order. */
  primaries: SlicedScenario[];
  smsHome: Map<string, { scenario: string; index: number; sms: SmsRecord }>;
  /** Statement files of this scenario that the engine must hold: their rows apply nothing. */
  heldFiles: Set<string>;
}

export function buildRefs(sc: SlicedScenario, all: readonly SlicedScenario[]): Refs {
  const primaries = all.filter((o) => o.def.story === sc.def.story && o.def.sms !== null);
  const smsHome = new Map<string, { scenario: string; index: number; sms: SmsRecord }>();
  for (const p of primaries) {
    for (const [index, sms] of p.sms.entries()) smsHome.set(sms.id, { scenario: p.def.name, index, sms });
  }
  return { sc, primaries, smsHome, heldFiles: new Set(sc.def.held.map((h) => h.file)) };
}

export function rowRef(r: Refs, rowId: string | undefined): RowRef | null {
  if (rowId === undefined) return null;
  return r.sc.rowRefs.get(rowId) ?? null;
}

/** Row in this scenario whose statement is applied (not held). */
export function appliedRow(r: Refs, rowId: string | undefined): RowRef | null {
  const ref = rowRef(r, rowId);
  return ref === null || r.heldFiles.has(ref.file) ? null : ref;
}

export function smsRef(r: Refs, smsId: string | undefined): SmsRef | null {
  if (smsId === undefined) return null;
  const home = r.smsHome.get(smsId);
  if (!home) return null;
  const base = { index: home.index, sender: home.sms.sender, receivedAt: home.sms.receivedAt };
  return home.scenario === r.sc.def.name ? base : { scenario: home.scenario, ...base };
}

/** True when the SMS is replayed by this scenario's sms.json. */
export function smsHere(r: Refs, smsId: string | undefined): boolean {
  return smsId !== undefined && r.smsHome.get(smsId)?.scenario === r.sc.def.name;
}

/** Primary scenario whose replay first touches the fact (its SMS, else its statement row). */
export function triggerScenario(r: Refs, f: Fact): string | null {
  const smsId = 'smsId' in f ? f.smsId : undefined;
  if (smsId !== undefined) return r.smsHome.get(smsId)?.scenario ?? null;
  const rowId = 'rowId' in f ? f.rowId : undefined;
  if (rowId === undefined) return null;
  return r.primaries.find((p) => p.rowRefs.has(rowId))?.def.name ?? null;
}

/** Order in which this scenario's replay touches a fact: its SMS first, then statements in replay order. */
export function replayOrder(r: Refs, f: Fact): number {
  const smsId = 'smsId' in f ? f.smsId : undefined;
  if (smsHere(r, smsId)) return r.smsHome.get(smsId ?? '')?.index ?? 0;
  const rowId = 'rowId' in f ? f.rowId : undefined;
  const ref = rowRef(r, rowId);
  if (ref === null) return Number.MAX_SAFE_INTEGER;
  const step = r.sc.def.replay.findIndex((s) => 'statement' in s && s.statement === ref.file);
  return 1_000_000 + step * 10_000 + ref.seq;
}
