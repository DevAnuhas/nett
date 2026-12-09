/**
 * The blog's feed: one Atom document of every published post, newest first. Built from the same
 * list the blog page shows, so a draft is in neither.
 */
import type { Post } from './posts';

/** Text made safe to sit inside an XML element or attribute. */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

interface FeedInput {
  /** Published posts, newest first. */
  posts: readonly Post[];
  /** The website's origin, with no trailing slash. */
  siteUrl: string;
}

function entry(post: Post, siteUrl: string): string {
  const url = `${siteUrl}/blog/${post.slug}`;
  const author = post.author === null ? '' : `\n    <author><name>${escapeXml(post.author)}</name></author>`;
  return `  <entry>
    <title>${escapeXml(post.title)}</title>
    <link href="${escapeXml(url)}"/>
    <id>${escapeXml(url)}</id>
    <updated>${post.date}T00:00:00Z</updated>
    <summary>${escapeXml(post.summary)}</summary>${author}
  </entry>`;
}

/** The Atom feed. With no posts it is a valid, empty feed dated at the start of the web's clock. */
export function atomFeed({ posts, siteUrl }: FeedInput): string {
  const published = posts.filter((post) => !post.draft);
  const updated = published[0]?.date ?? '1970-01-01';
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Nett blog</title>
  <link href="${siteUrl}/blog"/>
  <link rel="self" href="${siteUrl}/blog/feed.xml"/>
  <id>${siteUrl}/blog</id>
  <updated>${updated}T00:00:00Z</updated>
${published.map((post) => entry(post, siteUrl)).join('\n')}
</feed>
`;
}
