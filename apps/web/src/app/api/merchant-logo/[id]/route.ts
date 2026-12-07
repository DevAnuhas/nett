import { isUuid } from '@nett/server/platform/validate.ts';
import { NettError, system, withUser, withinDeadline } from '@nett/server';
import { logoReviewBytes } from '@nett/server/merchant-logos/store.ts';
import { getViewer } from '@/lib/data/viewer';
import { getReadSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';

async function reviewBytes(id: string): Promise<Uint8Array | null> {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') return null;
  try {
    return await keepAlive(
      withUser(getReadSql(), viewer.actor, async (ctx) => logoReviewBytes(ctx, id), {
        readOnly: true,
        acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS,
      }),
    );
  } catch (error) {
    if (error instanceof NettError && error.code === 'not_found') return null;
    throw error;
  }
}

export async function GET(
  request: Request,
  context: RouteContext<'/api/merchant-logo/[id]'>,
): Promise<Response> {
  const { id } = await context.params;
  if (!isUuid(id)) return new Response(null, { status: 404 });
  const review = new URL(request.url).searchParams.get('review') === '1';
  const png = review
    ? await reviewBytes(id)
    : await keepAlive(
        withinDeadline(
          async (signal) => system.publishedMerchantLogo(getReadSql(), id, signal),
          READ_ACQUIRE_TIMEOUT_MS,
        ),
      );
  if (png === null) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(png), {
    headers: {
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'cache-control': review ? 'no-store' : 'public, max-age=0, must-revalidate',
    },
  });
}
