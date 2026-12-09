import { describe, expect, it } from 'vitest';
import { atomFeed, escapeXml } from './feed';
import type { Post } from './posts';

function post(slug: string, date: string, extra: Partial<Post> = {}): Post {
  return {
    slug,
    title: `Title of ${slug}`,
    date,
    summary: `About ${slug}.`,
    author: null,
    draft: false,
    body: '',
    ...extra,
  };
}

const SITE = 'https://nettsavings.com';

describe('escapeXml', () => {
  it('escapes the five characters XML keeps for itself', () => {
    expect(escapeXml(`Tom & "Jerry" <b>it's</b>`)).toBe(
      'Tom &amp; &quot;Jerry&quot; &lt;b&gt;it&apos;s&lt;/b&gt;',
    );
  });
});

describe('atomFeed', () => {
  it('lists each published post with its address, day and summary', () => {
    const feed = atomFeed({
      posts: [post('newer', '2026-12-09'), post('older', '2026-11-01')],
      siteUrl: SITE,
    });
    expect({
      entries: feed.split('<entry>').length - 1,
      first: feed.indexOf('/blog/newer') < feed.indexOf('/blog/older'),
      link: feed.includes('<link href="https://nettsavings.com/blog/newer"/>'),
      updated: feed.includes('<updated>2026-12-09T00:00:00Z</updated>'),
      summary: feed.includes('<summary>About newer.</summary>'),
      self: feed.includes('<link rel="self" href="https://nettsavings.com/blog/feed.xml"/>'),
    }).toStrictEqual({ entries: 2, first: true, link: true, updated: true, summary: true, self: true });
  });

  it('never carries a draft, even when handed one', () => {
    const feed = atomFeed({
      posts: [post('secret', '2026-12-10', { draft: true }), post('out', '2026-12-01')],
      siteUrl: SITE,
    });
    expect([feed.includes('secret'), feed.split('<entry>').length - 1]).toStrictEqual([false, 1]);
  });

  it('is a valid, empty feed when nothing is published', () => {
    const feed = atomFeed({ posts: [], siteUrl: SITE });
    expect([
      feed.startsWith('<?xml version="1.0" encoding="utf-8"?>'),
      feed.includes('<entry>'),
      feed.trimEnd().endsWith('</feed>'),
    ]).toStrictEqual([true, false, true]);
  });

  it('names the author only when the post has one', () => {
    const feed = atomFeed({
      posts: [post('signed', '2026-12-09', { author: 'A. Writer' }), post('plain', '2026-12-01')],
      siteUrl: SITE,
    });
    expect(feed.split('<author>').length - 1).toBe(1);
    expect(feed).toContain('<author><name>A. Writer</name></author>');
  });

  it('escapes what a title or summary holds', () => {
    const feed = atomFeed({
      posts: [post('x', '2026-12-09', { title: 'Rs 5 < Rs 6 & "more"', summary: '<script>' })],
      siteUrl: SITE,
    });
    expect([feed.includes('Rs 5 &lt; Rs 6 &amp; &quot;more&quot;'), feed.includes('<script>')]).toStrictEqual(
      [true, false],
    );
  });
});
