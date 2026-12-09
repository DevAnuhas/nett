import type { ReactElement } from 'react';
import { ButtonLink } from '@/components/ui/button-link';
import uiStyles from '@/components/ui/ui.module.css';
import { cx } from '@/lib/cx';
import { APP_URL } from '@/lib/site';
import styles from './download.module.css';

interface WebPanelProps {
  /** The page's one mint button, while there is no App Store listing to lead with. */
  primary: boolean;
}

/** The web app: Nett in a browser, at its own address. Signing in happens there, never here. */
export function WebPanel({ primary }: WebPanelProps): ReactElement {
  return (
    <section className={cx(uiStyles.card, styles.panel)} aria-labelledby="web-title">
      <h2 id="web-title" className={styles.title}>
        In your browser
      </h2>
      <p className={styles.text}>
        Nett runs in any modern browser. Add it to your Home Screen to get alerts for new questions.
      </p>
      <div className={styles.actions}>
        <ButtonLink href={APP_URL} variant={primary ? 'primary' : 'secondary'}>
          Use Nett in your browser
        </ButtonLink>
      </div>
    </section>
  );
}
