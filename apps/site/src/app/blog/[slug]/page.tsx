import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactElement } from 'react';
import { PostFoot } from '@/components/blog/post-foot';
import { PageShell } from '@/components/layout/page-shell';
import { Prose } from '@/components/prose/prose';
import { isDevelopment } from '@/env';
import { diskSource, getPost, postDate } from '@/lib/blog/posts';
import type { Post } from '@/lib/blog/posts';
import { renderPost } from '@/lib/blog/render';

/** The post at this address, or null: no such post, or a draft anywhere but `next dev`. */
async function postAt(slug: string): Promise<Post | null> {
  return getPost(diskSource(), slug, { includeDrafts: isDevelopment() });
}

export async function generateMetadata({ params }: PageProps<'/blog/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const post = await postAt(slug);
  if (post === null) return { title: 'Not found' };
  return { title: post.title, description: post.summary, robots: post.draft ? { index: false } : undefined };
}

/** One post. A draft's address answers "not found" on the live website, like any address with no post. */
export default async function BlogPostPage({ params }: PageProps<'/blog/[slug]'>): Promise<ReactElement> {
  const { slug } = await params;
  const post = await postAt(slug);
  if (post === null) notFound();
  const day = postDate(post.date);
  return (
    <PageShell title={post.title} lead={post.summary} narrow kicker={post.draft ? `Draft · ${day}` : day}>
      <article>
        <Prose>{await renderPost(post.body)}</Prose>
      </article>
      <PostFoot post={post} />
    </PageShell>
  );
}
