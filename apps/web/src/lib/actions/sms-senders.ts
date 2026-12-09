'use server';
/**
 * The senders a person binds to an account (D-132): for a bank Nett has no plug-in for, Nett stores
 * and reads only the messages of a sender the person added. The sender comes back in its stored
 * form (`normalizeSender`). The sender itself stays out of the audit detail: it can be a number.
 */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { normalizeSender } from '@nett/core/sender.ts';
import { formats } from '@nett/server';
import type { SmsSender } from '@nett/server/formats.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { senderRefusal } from '@/lib/settings/sms-senders';
import { uiError } from '@/lib/ui-error';

/** Empty is the server's to refuse, in its own words; the input caps what a person can type. */
const SENDER = z.string().max(64);
const BIND = z.object({ sender: SENDER, accountId: z.uuid() });

export async function bindSmsSenderAction(input: unknown): Promise<ActionResult<SmsSender>> {
  const parsed = BIND.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'bind_sms_sender',
    explain: senderRefusal,
    overrides: {
      not_found: { title: 'Sender not added', message: 'That account is no longer there. Choose another.' },
    },
    real: async (ctx) => formats.bindSmsSender(ctx, parsed.data),
    fixture: () => ({ sender: normalizeSender(parsed.data.sender), accountId: parsed.data.accountId }),
    target: (r) => ({ type: 'account', id: r.accountId }),
  });
  if (result.ok) refresh();
  return result;
}

export async function unbindSmsSenderAction(sender: unknown): Promise<ActionResult<null>> {
  const parsed = SENDER.safeParse(sender);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'unbind_sms_sender',
    real: async (ctx) => {
      await formats.unbindSmsSender(ctx, parsed.data);
      return null;
    },
    fixture: () => null,
  });
  if (result.ok) refresh();
  return result;
}
