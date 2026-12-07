'use client';

import { useCallback, useState, useTransition } from 'react';
import type { ConfirmResult, RememberOffer } from '@nett/server/contracts-ai.ts';
import { Button } from '@/components/ui/button';
import { rememberProposalAction, undoProposalAction } from '@/lib/actions/ai';
import { problemToast, showToast } from '@/lib/feedback/toasts';

interface ProposalConfirmedProps {
  result: ConfirmResult;
  rememberOffer: RememberOffer | null;
  onDone: () => void;
}

export function ProposalConfirmed({ result, rememberOffer, onDone }: ProposalConfirmedProps) {
  const [remembered, setRemembered] = useState(false);
  const [pending, startTransition] = useTransition();
  const undo = useCallback(() => {
    startTransition(async () => {
      const answer = await undoProposalAction(result.undo);
      if (answer.ok) {
        showToast('Filing undone');
        onDone();
      } else problemToast(answer.error);
    });
  }, [onDone, result.undo]);

  const remember = useCallback(() => {
    startTransition(async () => {
      const answer = await rememberProposalAction({ proposalId: result.proposalId });
      if (answer.ok) {
        setRemembered(true);
        showToast('Saved to What Nett remembers', answer.data.replaced?.fact);
      } else problemToast(answer.error);
    });
  }, [result.proposalId]);

  return (
    <div className="flex flex-col gap-3">
      <output>Filed</output>
      {rememberOffer === null ? null : (
        <>
          <p className="text-sm">{rememberOffer.fact}</p>
          <Button type="button" variant="outline" disabled={pending || remembered} onClick={remember}>
            {remembered ? 'Remembered' : 'Remember'}
          </Button>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={undo}>
          Undo
        </Button>
        <Button type="button" disabled={pending} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
