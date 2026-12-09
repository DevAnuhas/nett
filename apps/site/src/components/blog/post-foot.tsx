import type { ReactElement } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import { primaryAction } from '@/lib/app-store';
import type { Post } from '@/lib/blog/posts';
import styles from './blog.module.css';

/** Under a post: who wrote it, when it says, and one link, the website's own action. */
export function PostFoot({ post }: { post: Post }): ReactElement {
  const action = primaryAction();
  return (
    <>
      {post.author === null ? null : <p className={styles.author}>By {post.author}</p>}
      <div className={styles.back}>
        <ChevronLink href={action.href}>{action.label}</ChevronLink>
      </div>
    </>
  );
}
