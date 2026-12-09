import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { PostList } from '@/components/blog/post-list';
import { PageShell } from '@/components/layout/page-shell';
import { EmptyState } from '@/components/state/empty-state';
import { ButtonLink } from '@/components/ui/button-link';
import { isDevelopment } from '@/env';
import { diskSource, listPosts } from '@/lib/blog/posts';

export const metadata: Metadata = {
  title: 'Blog',
  description: 'Notes on how Nett works, and what has changed.',
};

/**
 * The blog. Drafts are listed only under `next dev`. Until a post is published nothing on the
 * website links here (lib/nav.ts); someone who types the address gets a card that says what will
 * appear, never a "coming soon" and never an error.
 */
export default async function BlogPage(): Promise<ReactElement> {
  const posts = await listPosts(diskSource(), { includeDrafts: isDevelopment() });
  return (
    <PageShell title="Blog" lead="Notes on how Nett works, and what has changed." narrow>
      {posts.length === 0 ? (
        <EmptyState
          title="No posts yet"
          text="Notes on how Nett reads a statement, what a verified balance means, and what is new will appear here."
        >
          <ButtonLink href="#news" variant="secondary">
            Get Nett news by email
          </ButtonLink>
        </EmptyState>
      ) : (
        <PostList posts={posts} />
      )}
    </PageShell>
  );
}
