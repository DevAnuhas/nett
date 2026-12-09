import { Check } from 'lucide-react';
import type { ReactElement } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import styles from './home.module.css';
import { PrivacyTile } from './privacy-tile';

/** Five facts, each one the privacy page states (components/legal/legal-pages.test.tsx holds the page to them). */
export const KEEPS = [
  'One-time passwords are dropped before anything is stored.',
  'Texts from anyone but your bank are never stored.',
  'Nett does not sell your data or share it for advertising.',
  'Your data is stored in Mumbai, India.',
  'You can delete your account, and everything in it, from Settings.',
] as const;

/** What Nett keeps, and what it doesn't: five plain lines, and the way to the whole page. */
export function Keeps(): ReactElement {
  return (
    <div className={styles.feature}>
      <div className={styles.featureCopy}>
        <ul className={styles.facts}>
          {KEEPS.map((line) => (
            <li key={line} className={styles.fact}>
              <Check aria-hidden="true" className={styles.factMark} />
              {line}
            </li>
          ))}
        </ul>
        <ChevronLink href="/privacy">Read the privacy draft</ChevronLink>
      </div>
      <div className={styles.featureVisual}>
        <PrivacyTile />
      </div>
    </div>
  );
}
