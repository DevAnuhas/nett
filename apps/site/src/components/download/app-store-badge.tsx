import type { ReactElement } from 'react';
import { APP_STORE_BADGE } from '@/lib/app-store-badge';
import styles from './download.module.css';

/**
 * Apple's badge as the link to the listing: Apple's artwork, unchanged, with the clear space its
 * guidelines ask for. The badge is the button here, so the page has no mint one beside it.
 */
export function AppStoreBadge({ url }: { url: string }): ReactElement {
  return (
    <a className={styles.badge} href={url} rel="noreferrer">
      {/* oxlint-disable-next-line nextjs/no-img-element -- next/image writes a style attribute, which the Content-Security-Policy refuses; this file is already the size it is shown at */}
      <img
        src={APP_STORE_BADGE.src}
        alt={APP_STORE_BADGE.alt}
        width={APP_STORE_BADGE.width}
        height={APP_STORE_BADGE.height}
      />
    </a>
  );
}
