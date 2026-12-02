import type { ImportResult } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';

const LABEL: Record<ImportResult['status'], { kind: 'verified' | 'attention' | 'neutral'; text: string }> = {
  reconciled: { kind: 'verified', text: 'Reconciled' },
  duplicate_file: { kind: 'neutral', text: 'Already imported' },
  held: { kind: 'attention', text: 'Held' },
  failed: { kind: 'attention', text: 'Not read' },
};

export function ImportStatusChip({ status }: { status: ImportResult['status'] }) {
  const { kind, text } = LABEL[status];
  return <Chip kind={kind}>{text}</Chip>;
}
