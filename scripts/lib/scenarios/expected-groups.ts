/**
 * The grouped review queue a scenario shows right after its replay (contracts-5 §A): its open
 * "what was it?" questions grouped by the key core derives from what the engine reads, the
 * statement row as the bank's plug-in classifies it (questionGroupKey). Two or more with one key,
 * kind and currency make a group; every other open question is single.
 */
import { getParser } from '../../../packages/core/src/parsers/index.ts';
import { questionGroupKey, subjectPattern } from '../../../packages/core/src/rules/index.ts';
import type { ClassifySubject } from '../../../packages/core/src/rules/index.ts';
import type { Minor } from '../../../packages/core/src/types.ts';
import type { ExpectedGroups, ExpectedQuestion } from './model.ts';
import type { SlicedScenario } from './slice.ts';

const GROUPED = new Set(['categorize', 'transfer_or_spend']);

/** What a rule from the question's statement row would match (the engine's rule subject). */
function subjectOf(sc: SlicedScenario, q: ExpectedQuestion): ClassifySubject | null {
  const { row } = q.subject;
  if (row === undefined) return null;
  const st = sc.statements.find((s) => s.slice.file === row.file);
  const parsed = st?.parsed.rows[row.seq];
  if (st === undefined || parsed === undefined) throw new Error(`${row.file} seq ${row.seq}: no such row`);
  const parser = getParser(st.slice.bank);
  if (parser === null) throw new Error(`no parser for ${st.slice.bank}`);
  const kind = parser.classifyRow(parsed);
  return {
    accountId: st.slice.bank,
    direction: row.amountMinor < 0 ? 'debit' : 'credit',
    amountMinor: Math.abs(row.amountMinor),
    merchant: 'merchant' in kind && typeof kind.merchant === 'string' ? kind.merchant : null,
    description: parsed.description,
  };
}

interface Member {
  question: ExpectedQuestion;
  label: string;
}

export function questionGroups(sc: SlicedScenario, questions: readonly ExpectedQuestion[]): ExpectedGroups {
  const open = questions.filter((q) => q.endState === 'open');
  const byKey = new Map<string, Member[]>();
  const loose: ExpectedQuestion[] = [];
  for (const question of open) {
    const subject = GROUPED.has(question.kind) ? subjectOf(sc, question) : null;
    const key = subject === null ? null : questionGroupKey(subject);
    const label = subject === null ? undefined : subjectPattern(subject)?.pattern;
    if (key === null || label === undefined) {
      loose.push(question);
      continue;
    }
    const part = `${key}#${question.kind}`;
    byKey.set(part, [...(byKey.get(part) ?? []), { question, label }]);
  }
  const groups = [...byKey.values()].flatMap((members) => {
    const [first] = members;
    if (first === undefined || members.length < 2) {
      loose.push(...members.map((m) => m.question));
      return [];
    }
    const dates = members.map((m) => m.question.subject.date).toSorted();
    const totalMinor: Minor = members.reduce((sum, m) => sum + Math.abs(m.question.subject.amountMinor), 0);
    return [
      {
        label: first.label,
        kind: first.question.kind,
        count: members.length,
        totalMinor,
        firstDate: dates.at(0) ?? '',
        lastDate: dates.at(-1) ?? '',
      },
    ];
  });
  return {
    groups: groups.toSorted(
      (a, b) => b.totalMinor - a.totalMinor || b.count - a.count || a.label.localeCompare(b.label),
    ),
    singles: loose
      .map((q) => ({
        label: q.subject.merchant ?? q.subject.counterparty ?? q.subject.row?.description ?? q.kind,
        kind: q.kind,
        date: q.subject.date,
        amountMinor: q.subject.amountMinor,
      }))
      .toSorted((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label)),
  };
}
