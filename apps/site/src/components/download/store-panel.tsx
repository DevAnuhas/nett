import type { ReactElement } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import uiStyles from '@/components/ui/ui.module.css';
import type { AppStoreState } from '@/lib/app-store';
import { cx } from '@/lib/cx';
import { IOS_MINIMUM } from '@/lib/site';
import { AppStoreBadge } from './app-store-badge';
import styles from './download.module.css';

/**
 * Where the iPhone app stands. Until it is listed, this says so plainly and shows no badge: a badge
 * that leads nowhere would be a lie. Once listed, Apple's badge is the link.
 */
export function StorePanel({ store }: { store: AppStoreState }): ReactElement {
  if (store.listed) {
    return (
      <section className={cx(uiStyles.card, styles.panel)} aria-labelledby="store-title">
        <h2 id="store-title" className={styles.title}>
          Nett is on the App Store
        </h2>
        <p className={styles.text}>
          It is listed as {store.name}, in {store.availability}. iPhone, iOS {IOS_MINIMUM} or later.
        </p>
        <div className={styles.actions}>
          <AppStoreBadge url={store.url} />
        </div>
      </section>
    );
  }
  return (
    <section className={cx(uiStyles.card, styles.panel)} aria-labelledby="store-title">
      <h2 id="store-title" className={styles.title}>
        Coming to the App Store in {store.availability}
      </h2>
      <p className={styles.text}>
        Nett for iPhone is in testing. When it is on the App Store it will be listed as {store.name}, and this
        page will link straight to it. iPhone, iOS {IOS_MINIMUM} or later.
      </p>
      <div className={styles.actions}>
        <ChevronLink href="#news">Get Nett news by email</ChevronLink>
      </div>
    </section>
  );
}
