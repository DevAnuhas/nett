import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { loadProfile } from '@/lib/data/settings';
import { AiConsentNotice } from './ai-consent-notice';

export async function AiConsentSlot() {
  if (!AI_DISCLOSURE.approved) return null;
  const loaded = await loadProfile();
  if (!loaded.ok) return null;
  const { isDemo, aiConsented, aiEnabled, aiDisclosureVersion } = loaded.data;
  if (isDemo || aiConsented || !aiEnabled || aiDisclosureVersion !== AI_DISCLOSURE.version) return null;
  return <AiConsentNotice />;
}
