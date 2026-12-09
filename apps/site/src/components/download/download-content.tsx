import type { ReactElement } from 'react';
import type { AppStoreState } from '@/lib/app-store';
import { AndroidPanel } from './android-panel';
import styles from './download.module.css';
import { IphonePanel } from './iphone-panel';
import { StorePanel } from './store-panel';
import { WebPanel } from './web-panel';

/** The download page's sheet, for either state of the listing (docs/design/website.md, Download). */
export function DownloadContent({ store }: { store: AppStoreState }): ReactElement {
  return (
    <div className={styles.layout}>
      <div className={styles.column}>
        <StorePanel store={store} />
        <WebPanel primary={!store.listed} />
      </div>
      <div className={styles.column}>
        <IphonePanel />
        <AndroidPanel />
      </div>
    </div>
  );
}
