import type { MetadataRoute } from 'next';
import { diskSource, listPosts } from '@/lib/blog/posts';
import { SITE_URL } from '@/lib/site';

/** The pages worth finding. The legal drafts are left out until they are in effect. */
const PATHS = ['/', '/download', '/mcp', '/mcp/tools', '/support'] as const;

/**
 * The sitemap. The blog and its posts join with the first published post; a draft is never in it,
 * and neither is a list with nothing on it.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await listPosts(diskSource(), { includeDrafts: false });
  const blog = posts.length === 0 ? [] : ['/blog', ...posts.map((post) => `/blog/${post.slug}`)];
  return [...PATHS, ...blog].map((path) => ({ url: `${SITE_URL}${path}` }));
}
