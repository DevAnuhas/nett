import type { ReactElement } from 'react';
import { Slab } from '@/components/layout/slab';
import { Phone } from '@/components/phone/phone';
import { ButtonLink } from '@/components/ui/button-link';
import { primaryAction } from '@/lib/app-store';
import { APP_URL } from '@/lib/site';
import styles from './home.module.css';

/**
 * The website hero (docs/design/components.md): the lit slab full width, a headline in Outfit that
 * goes from light to semibold mint, one paragraph, the primary button, and the phone.
 */
export function Hero(): ReactElement {
  const primary = primaryAction();
  return (
    <Slab>
      <div className={`container ${styles.hero}`}>
        <div className={styles.copy}>
          <h1 className={styles.headline}>
            Every rupee, <strong className={styles.headlineStrong}>accounted for.</strong>
          </h1>
          <p className={styles.intro}>
            Nett reads your bank texts and statements, checks every balance to the cent, and shows what is
            safe to spend until payday.
          </p>
          <div className={styles.actions}>
            <ButtonLink href={primary.href} variant="primary">
              {primary.label}
            </ButtonLink>
            <ButtonLink href={APP_URL} variant="secondary" onSlab>
              Use it in your browser
            </ButtonLink>
          </div>
        </div>
        <div className={styles.picture}>
          <Phone />
        </div>
      </div>
    </Slab>
  );
}
