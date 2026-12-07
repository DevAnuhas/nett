'use client';

import { useCallback, useId, useState, useTransition } from 'react';
import type { SubmitEvent } from 'react';
import type { MemoryFact } from '@nett/server/contracts-ai.ts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { deleteMemoryFactAction, updateMemoryFactAction } from '@/lib/actions/ai';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { ConfirmButton } from './confirm-button';

export function MemoryRow({ fact }: { fact: MemoryFact }) {
  const fields = useId();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const { split } = fact;

  const save = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const nextSplit =
        split === null || form.get('clearSplit') === 'on'
          ? null
          : {
              categoryId: split.category.id,
              myWeight: Number(form.get('myWeight')),
              shares: split.shares.map(({ personId }) => ({ personId, weight: Number(form.get(personId)) })),
            };
      startTransition(async () => {
        const result = await updateMemoryFactAction({
          factId: fact.id,
          fact: form.get('fact'),
          split: nextSplit,
        });
        if (!result.ok) {
          problemToast(result.error);
          return;
        }
        showToast('Memory saved');
        setEditing(false);
      });
    },
    [fact.id, split],
  );
  const edit = useCallback(() => {
    setEditing(true);
  }, []);
  const cancel = useCallback(() => {
    setEditing(false);
  }, []);
  const forget = useCallback(async () => deleteMemoryFactAction(fact.id), [fact.id]);

  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      {editing ? (
        <form className="flex flex-col gap-3" onSubmit={save}>
          <label className="text-sm font-medium" htmlFor={fields}>
            Remembered fact
          </label>
          <Textarea id={fields} name="fact" defaultValue={fact.fact} required maxLength={280} />
          {split === null ? null : (
            <fieldset disabled={pending} className="grid grid-cols-[1fr_6rem] items-center gap-2">
              <legend className="mb-2 text-sm font-medium">Split weights · {split.category.name}</legend>
              <label htmlFor={`${fields}-mine`}>My share</label>
              <Input
                id={`${fields}-mine`}
                name="myWeight"
                type="number"
                min={0}
                step={1}
                defaultValue={split.myWeight}
                required
              />
              {split.shares.map((person) => (
                <div key={person.personId} className="contents">
                  <label htmlFor={`${fields}-${person.personId}`}>{person.name}</label>
                  <Input
                    id={`${fields}-${person.personId}`}
                    name={person.personId}
                    type="number"
                    min={0}
                    step={1}
                    defaultValue={person.weight}
                    required
                  />
                </div>
              ))}
              <label htmlFor={`${fields}-context`} className="col-span-2 flex items-center gap-2">
                <Switch id={`${fields}-context`} name="clearSplit" /> Use only as context
              </label>
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>
              Save
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <h3 className="text-sm font-medium">{fact.fact}</h3>
          {fact.merchant === null ? null : (
            <p className="text-sm text-muted-foreground">{fact.merchant.label}</p>
          )}
          {split === null ? null : (
            <p className="text-sm text-muted-foreground">
              {split.category.name} · {['You', ...split.shares.map(({ name }) => name)].join(', ')}
            </p>
          )}
          <details className="text-sm">
            <summary>Your original words</summary>
            <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{fact.originalWords}</p>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={edit}>
              Edit
            </Button>
            <ConfirmButton
              label="Forget this fact"
              visibleLabel="Forget"
              title="Forget this fact?"
              description="Nett will stop using this fact or its split on future payments."
              done="Memory removed"
              onConfirm={forget}
            />
          </div>
        </>
      )}
    </article>
  );
}
