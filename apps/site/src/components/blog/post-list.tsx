import type { ReactElement } from 'react';
import { Chip } from '@/components/ui/chip';
import { SiteLink } from '@/components/ui/site-link';
import uiStyles from '@/components/ui/ui.module.css';
import { postDate } from '@/lib/blog/posts';
import type { Post } from '@/lib/blog/posts';
import { cx } from '@/lib/cx';
import styles from './blog.module.css';

/** The posts, newest first: a day, a title that is the link, and one line about it. */
export function PostList({ posts }: { posts: readonly Post[] }): ReactElement {
  return (
    <ul className={cx(uiStyles.card, styles.list)}>
      {posts.map((post) => (
        <li key={post.slug} className={styles.item}>
          <div className={styles.meta}>
            <time dateTime={post.date}>{postDate(post.date)}</time>
            {post.draft ? <Chip kind="dashed">Draft</Chip> : null}
          </div>
          <h2 className={styles.title}>
            <SiteLink href={`/blog/${post.slug}`} className={styles.titleLink}>
              {post.title}
            </SiteLink>
          </h2>
          <p className={styles.summary}>{post.summary}</p>
        </li>
      ))}
    </ul>
  );
}
