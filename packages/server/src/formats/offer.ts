/**
 * What the upload offers when learning formats is on (docs/learned-formats.md §8.1, D-131): learn a
 * layout nothing reads yet, or learn again a layout whose saved template now fails a check (show
 * the mismatch and ask). Read-only. While learning is off this reads nothing and offers nothing,
 * and the upload imports as it always has.
 */
import { readStatementTable } from '@nett/core/formats/read.ts';
import type { StatementTable } from '@nett/core/formats/table.ts';
import { statementSample } from '@nett/core/formats/sample.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { Ctx } from '../db.ts';
import { checkAiGate } from '../ai/gate.ts';
import { detectStatement } from '../engine/parsers.ts';
import { loadPlaces, loadProfile, STATEMENT_KINDS } from '../engine/places.ts';
import { formatLearningOn } from './config.ts';
import { readLearnedStatement } from './statements.ts';

export interface StatementAccount {
  id: string;
  name: string;
}

export interface LearnOffer {
  /** The person's bank and card accounts: which one the statement is for. */
  accounts: StatementAccount[];
  /** True: a saved layout reads this file but it fails a check; learning replaces that layout. */
  relearn: boolean;
}

/** The offer's seams: the switch and whether the gate would let this person's call through. */
export interface OfferSeams {
  on: () => boolean;
  gateOpen: (ctx: Ctx, ports: AiPorts) => Promise<boolean>;
}

export const OFFER_SEAMS: OfferSeams = {
  on: () => formatLearningOn(),
  gateOpen: async (ctx, ports) => {
    const gate = await checkAiGate(ctx, ports);
    return gate.enabled;
  },
};

/** The person's live bank and card accounts, by name: the choices for "which account is it for?". */
export async function statementAccounts(ctx: Ctx): Promise<StatementAccount[]> {
  const places = await loadPlaces(ctx);
  return places.list
    .filter((p) => STATEMENT_KINDS.has(p.kind) && !p.archived)
    .map((p) => ({ id: p.id, name: p.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether an offer could be made at all, before anything is read or a transaction opened: learning
 * is on and there is a model to learn with. The upload entry asks this first (submit.ts).
 */
export function mayOffer(ports: AiPorts | null, seams: OfferSeams): boolean {
  return seams.on() && ports?.formats !== undefined;
}

/**
 * Whether to offer learning this file's layout: only while learning is on and the gate would let
 * this person's call through, for a file that opens as a table and that no plug-in reads. A saved
 * layout that reads it cleanly needs no offer; one that reads it but fails a check is offered again.
 */
export async function learnOffer(
  ctx: Ctx,
  ports: AiPorts | null,
  file: { fileName: string; bytes: Uint8Array; table?: StatementTable },
  seams: OfferSeams = OFFER_SEAMS,
): Promise<LearnOffer | null> {
  if (!mayOffer(ports, seams) || ports === null) return null;
  if (!(await seams.gateOpen(ctx, ports))) return null;
  // A PDF arrives already read (formats/upload.ts); a spreadsheet is read here.
  const table =
    file.table === undefined
      ? await readStatementTable(file.bytes)
      : { ok: true as const, table: file.table };
  if (!table.ok || statementSample(table.table) === null) return null;
  if (detectStatement(file.fileName, file.bytes) !== null) return null;
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const read = await readLearnedStatement(ctx, { table: table.table }, { places, profile });
  if (read?.kind === 'read') return null;
  return { accounts: await statementAccounts(ctx), relearn: read?.kind === 'failed' };
}
