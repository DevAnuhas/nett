import { PasskeyPrompt } from '@/components/auth/passkey-prompt';
import { uiFixturesEnabled } from '@/env';
import { passkeyOfferPending } from '@/lib/auth/passkey-offer-server';

/** The passkey card, only for the session a code or link sign-in just made (never the demo). */
export async function PasskeyOfferSlot() {
  if (!(await passkeyOfferPending())) return null;
  return <PasskeyPrompt fixture={uiFixturesEnabled()} />;
}
