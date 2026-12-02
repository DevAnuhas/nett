import { redirect } from 'next/navigation';
import { ErrorState } from '@/components/nett/error-state';
import { loadConsent } from '@/lib/data/oauth';
import { getViewer } from '@/lib/data/viewer';
import { authorizationIdParam } from '@/lib/oauth/consent';
import { uiError } from '@/lib/ui-error';
import { ConsentForm } from './consent-form';

const NO_REQUEST = uiError('invalid_input', {
  invalid_input: {
    title: 'No connection request here',
    message: 'Open this page from the app that wants to connect to nett.',
  },
});

const BAD_RETURN = uiError('unexpected', {
  unexpected: {
    title: 'This app gave an address nett will not open',
    message: 'Connect it again from the app.',
  },
});

export async function ConsentContent({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string | string[] }>;
}) {
  const [params, viewer] = await Promise.all([searchParams, getViewer()]);
  const authorizationId = authorizationIdParam(params.authorization_id);
  if (authorizationId === null) return <ErrorState error={NO_REQUEST} />;
  const loaded = await loadConsent(authorizationId);
  if (!loaded.ok) return <ErrorState error={loaded.error} />;
  const view = loaded.data;
  if (view.kind === 'return') redirect(view.url);
  if (view.kind === 'invalid') return <ErrorState error={BAD_RETURN} />;
  return <ConsentForm request={view.request} fixture={viewer.kind === 'fixture'} />;
}
