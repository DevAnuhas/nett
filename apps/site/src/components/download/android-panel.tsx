import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import styles from './download.module.css';

/** Android, honestly: there is no app, and what the browser can and cannot do there. */
export function AndroidPanel(): ReactElement {
  return (
    <section className={cx(uiStyles.card, styles.panel)} aria-labelledby="android-title">
      <h2 id="android-title" className={styles.title}>
        On Android
      </h2>
      <p className={styles.text}>
        There is no Android app. Nett works in your browser on Android for statements and for adding payments
        by hand. Reading bank texts needs an iPhone.
      </p>
    </section>
  );
}
