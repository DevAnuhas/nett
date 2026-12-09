/**
 * The blog's posts: MDX files in apps/site/content/blog, one per post, named by its address.
 *
 * Drafts never reach the live website. `includeDrafts` is true only under `next dev` (env.ts), so a
 * production build, a preview deployment included, neither lists a draft nor answers its address.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- posts are files, read on the server only
import { readFile, readdir } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { parsePost } from './frontmatter';
import type { Frontmatter } from './frontmatter';

export interface Post extends Frontmatter {
  /** The post's address under /blog: its file name without `.mdx`. */
  slug: string;
  /** The MDX after the frontmatter. */
  body: string;
}

/** Where posts are read from. The real one is a folder; tests pass their own. */
export interface BlogSource {
  /** Every file name in the folder. */
  list: () => Promise<readonly string[]>;
  /** The text of one of those files. */
  read: (name: string) => Promise<string>;
}

export interface PostOptions {
  includeDrafts: boolean;
}

const EXTENSION = '.mdx';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/**
 * content/blog, from the folder `next build` and `next start` run in (apps/site). The path is
 * spelled out in each call, not passed in, so Next's file tracing sees exactly this folder instead
 * of tracing the whole project; next.config.ts includes it for every route.
 */
export function diskSource(): BlogSource {
  return {
    list: async () => readdir(path.join(process.cwd(), 'content', 'blog')),
    read: async (name) => readFile(path.join(process.cwd(), 'content', 'blog', name), 'utf8'),
  };
}

async function readPost(source: BlogSource, name: string): Promise<Post> {
  const slug = name.slice(0, -EXTENSION.length);
  if (!SLUG.test(slug)) {
    throw new Error(`${name}: a post's file name must be lowercase words joined by single hyphens`);
  }
  const { frontmatter, body } = parsePost(await source.read(name), name);
  return { slug, ...frontmatter, body };
}

/** Every post, newest first; same-day posts by address. Drafts only when asked for. */
export async function listPosts(source: BlogSource, { includeDrafts }: PostOptions): Promise<Post[]> {
  const files = await source.list();
  const names = files.filter((name) => name.endsWith(EXTENSION));
  const posts = await Promise.all(names.map(async (name) => readPost(source, name)));
  return posts
    .filter((post) => includeDrafts || !post.draft)
    .toSorted((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

/**
 * One post by its address, or null when there is none to show: no such post, or a draft on the
 * live website. The address is only ever compared with the posts that exist, never used as a path.
 */
export async function getPost(source: BlogSource, slug: string, options: PostOptions): Promise<Post | null> {
  const posts = await listPosts(source, options);
  return posts.find((post) => post.slug === slug) ?? null;
}

/**
 * Whether the blog has anything published: what decides if "Blog" is linked from every page. It is
 * asked for on every page, so it never throws: if the posts cannot be read or one of them is
 * broken, there is no link, and the blog's own page is where the error shows. A broken post cannot
 * take the whole website down with it.
 */
export async function hasPublishedPosts(source: BlogSource): Promise<boolean> {
  try {
    const posts = await listPosts(source, { includeDrafts: false });
    return posts.length > 0;
  } catch {
    return false;
  }
}

const DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A post's day as a reader writes it: "10 December 2026". */
export function postDate(date: string): string {
  return DAY.format(new Date(`${date}T00:00:00Z`));
}
