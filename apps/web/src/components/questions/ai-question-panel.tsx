'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useId, useTransition } from 'react';
import type {
  ConfirmResult,
  ExplainResult,
  ProposalView,
  RememberOffer,
  RememberedSplitProposal,
} from '@nett/server/contracts-ai.ts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { confirmProposalAction } from '@/lib/actions/ai';
import type { useProposalWords } from '@/lib/questions/use-proposal-words';
import { canConfirmPreview, ProposalPreview } from './proposal-preview';

interface AiQuestionPanelProps {
  words: ReturnType<typeof useProposalWords>;
  remembered: RememberedSplitProposal | null;
  canExplain: boolean;
  confirming: boolean;
  onWritingChange: (writing: boolean) => void;
  onRefused: (message: string) => void;
  onCommitted: (result: ConfirmResult, offer: RememberOffer | null, refresh: () => void) => void;
  /** Today in the owner's time zone, by the server's clock: the preview dates its drafts by it. */
  today: string;
}

function canConfirm(proposal: ProposalView | null, explanation: ExplainResult | null): boolean {
  return (
    proposal !== null &&
    (explanation === null || explanation.followUp === null) &&
    explanation?.understood !== false &&
    canConfirmPreview(proposal.preview)
  );
}

export function AiQuestionPanel({
  words,
  remembered,
  canExplain,
  confirming,
  onWritingChange,
  onRefused,
  onCommitted,
  today,
}: AiQuestionPanelProps) {
  const router = useRouter();
  const wordsId = useId();
  const [writing, startWrite] = useTransition();
  const { text, explanation, followUp, waiting, problem, setProblem, send, cancel, change } = words;
  const proposal = explanation ?? remembered;
  const confirmable = canConfirm(proposal, explanation);
  const busy = confirming || writing || waiting;
  const confirm = useCallback(() => {
    if (proposal === null || !confirmable || busy) return;
    onWritingChange(true);
    startWrite(async () => {
      const result = await confirmProposalAction({
        proposalId: proposal.proposalId,
        version: proposal.version,
      }).catch(() => null);
      onWritingChange(false);
      if (result === null) {
        onRefused('Nett could not check whether this was saved. Confirm again to check.');
        return;
      }
      if (!result.ok) {
        onRefused(result.error.message);
        return;
      }
      onCommitted(result.data, explanation?.remember ?? null, () => {
        router.refresh();
      });
      setProblem(null);
    });
  }, [proposal, confirmable, busy, onWritingChange, onRefused, onCommitted, explanation, router, setProblem]);

  if (!canExplain && remembered === null) return null;
  const readyLabel = followUp === null ? 'Preview' : 'Answer';
  return (
    <div className="flex flex-col gap-3">
      {remembered !== null && explanation === null ? <p className="text-sm">{remembered.fact}</p> : null}
      {proposal === null ? null : <ProposalPreview drafts={proposal.preview} today={today} />}
      {confirmable ? (
        <Button type="button" disabled={busy} onClick={confirm}>
          Confirm
        </Button>
      ) : null}
      {canExplain ? (
        <form onSubmit={send} className="flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor={wordsId}>
            {followUp?.question ?? 'Tell Nett what happened'}
          </label>
          <Textarea id={wordsId} value={text} maxLength={1000} rows={3} disabled={busy} onChange={change} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" disabled={busy || text.trim().length === 0}>
              {waiting ? 'Working it out…' : readyLabel}
            </Button>
            {waiting ? (
              <Button type="button" variant="ghost" onClick={cancel}>
                Stop waiting
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {problem === null ? null : <output className="text-sm text-muted-foreground">{problem}</output>}
    </div>
  );
}
