import type { ReactElement } from 'react';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import styles from './download.module.css';

/** What the iPhone app adds to what a browser can do. Each is in the app today (docs/ios/ARCHITECTURE.md). */
const COMES = [
  ['Bank texts, caught as they arrive', 'An automation on your iPhone passes each bank alert to Nett.'],
  ['Widgets', 'Safe to spend on your Home Screen and Lock Screen.'],
  ['A Face ID lock', 'Off until you turn it on, in Settings.'],
  ['Statements from the share sheet', 'Send a statement file to Nett from any app.'],
] as const;

export function IphonePanel(): ReactElement {
  return (
    <section className={cx(uiStyles.card, styles.panel)} aria-labelledby="iphone-title">
      <h2 id="iphone-title" className={styles.title}>
        What comes with the iPhone app
      </h2>
      <ul className={styles.comes}>
        {COMES.map(([name, line]) => (
          <li key={name} className={styles.come}>
            <span className={styles.comeName}>{name}.</span> {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
