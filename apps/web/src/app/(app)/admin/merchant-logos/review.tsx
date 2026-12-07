import Image from 'next/image';
import { notFound } from 'next/navigation';
import { audited, NettError } from '@nett/server';
import { logoReviewQueue, merchantLogoSources } from '@nett/server/merchant-logos/store.ts';
import { Button } from '@/components/ui/button';
import { checkMerchantLogoAction, reviewMerchantLogoAction } from '@/lib/actions/merchant-logos';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { PublicMerchantSourceForm } from './source-form';
import type { AppStoreLogoFailure } from '@nett/server/merchant-logos/resolve.ts';

const appStoreFailureWords: Record<AppStoreLogoFailure, string> = {
  permission_missing: 'App Store artwork needs recorded permission.',
  lookup_unavailable: 'The App Store lookup did not return a result.',
  ambiguous_match: 'The App Store lookup found more than one match.',
  unverified_identity: 'The App Store app ID, seller or website could not be verified.',
  artwork_unavailable: 'The verified App Store artwork could not be copied.',
};

export async function MerchantLogoReview() {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const [sources, queue] = await keepAlive(
    audited(
      getSql(),
      viewer.actor,
      {
        action: 'admin.logo_view',
        acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
      },
      async (ctx) => Promise.all([merchantLogoSources(ctx), logoReviewQueue(ctx)]),
    ),
  ).catch((error: unknown) => {
    if (error instanceof NettError && error.code === 'not_found') notFound();
    throw error;
  });
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <h1 className="text-3xl font-semibold">Merchant logos</h1>
      <PublicMerchantSourceForm />
      <section className="flex flex-col gap-2" aria-labelledby="merchant-logo-sources">
        <h2 id="merchant-logo-sources" className="text-lg font-semibold">
          Public sources
        </h2>
        {sources.length === 0 ? <p>Add a verified website to start a check.</p> : null}
        {sources.map(({ source, checked_at: checked, last_app_store_failure: storeFailure }) => (
          <form
            key={source.merchantKey}
            action={checkMerchantLogoAction}
            className="flex flex-wrap items-center gap-3"
          >
            <input type="hidden" name="merchantKey" value={source.merchantKey} />
            <span>{source.merchantKey}</span>
            <span className="text-sm text-muted-foreground">
              {checked === null ? 'Awaiting check' : checked.toISOString().slice(0, 10)}
            </span>
            <Button type="submit" variant="outline" size="sm">
              Check source
            </Button>
            {storeFailure === null ? null : (
              <p className="w-full text-sm text-muted-foreground">{appStoreFailureWords[storeFailure]}</p>
            )}
          </form>
        ))}
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="merchant-logo-review">
        <h2 id="merchant-logo-review" className="text-lg font-semibold">
          Review queue
        </h2>
        {queue.length === 0 ? <p>No artwork to review.</p> : null}
        {queue.map((logo) => (
          <form
            key={logo.id}
            action={reviewMerchantLogoAction}
            className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
          >
            <input type="hidden" name="id" value={logo.id} />
            <Image src={`/api/merchant-logo/${logo.id}?review=1`} alt="" width={40} height={40} unoptimized />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{logo.merchant_key}</p>
              <p className="text-sm text-muted-foreground">
                {logo.width} × {logo.height} pixels
              </p>
              <p className="truncate text-sm text-muted-foreground">{logo.source_url}</p>
            </div>
            {logo.status === 'review' ? (
              <Button type="submit" name="decision" value="approve" size="sm">
                Approve
              </Button>
            ) : null}
            <Button
              type="submit"
              name="decision"
              value={logo.status === 'approved' ? 'unpublish' : 'reject'}
              variant="outline"
              size="sm"
            >
              {logo.status === 'approved' ? 'Unpublish' : 'Reject'}
            </Button>
          </form>
        ))}
      </section>
    </div>
  );
}
