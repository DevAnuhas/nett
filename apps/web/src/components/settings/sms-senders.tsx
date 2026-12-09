'use client';
import { ErrorState } from '@/components/nett/error-state';
import { bindSmsSenderAction, unbindSmsSenderAction } from '@/lib/actions/sms-senders';
import type { Loaded } from '@/lib/data/load';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { SmsSenderList } from './sms-sender-list';

interface SmsSendersProps {
  loaded: Loaded<SmsSendersView>;
  /** The public demo: Bank SMS capture is off there, so none of this shows. */
  demo: boolean;
  /** The server actions; tests pass their own (components cannot mock modules). */
  bindAction?: typeof bindSmsSenderAction;
  unbindAction?: typeof unbindSmsSenderAction;
}

/**
 * A bank's SMS sender, bound to one of the person's accounts (D-132): for a bank Nett has no plug-in
 * for, Nett stores and reads only the messages of a sender the person added. Self-contained: render
 * it wherever Settings has `loadSmsSenders()`'s result. Its data failing to load says so in place.
 */
export function SmsSenders({
  loaded,
  demo,
  bindAction = bindSmsSenderAction,
  unbindAction = unbindSmsSenderAction,
}: SmsSendersProps) {
  if (demo) return null;
  if (!loaded.ok) return <ErrorState error={loaded.error} compact />;
  return <SmsSenderList view={loaded.data} bindAction={bindAction} unbindAction={unbindAction} />;
}
