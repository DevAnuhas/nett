import { atomFeed } from '@/lib/blog/feed';
import { diskSource, listPosts } from '@/lib/blog/posts';
import { SITE_URL } from '@/lib/site';

export const dynamic = 'force-static';

/** One feed of every published post. Drafts are never in it, whatever the environment. */
export async function GET(): Promise<Response> {
  const posts = await listPosts(diskSource(), { includeDrafts: false });
  return new Response(atomFeed({ posts, siteUrl: SITE_URL }), {
    headers: { 'content-type': 'application/atom+xml; charset=utf-8' },
  });
}
