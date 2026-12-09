import type { ReactElement, ReactNode } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import styles from './home.module.css';

interface FeatureProps {
  /** A step's own heading. Left out when the section's headline already says it. */
  title?: string;
  /** One paragraph each. */
  text: readonly string[];
  /** Where to read more, when there is somewhere. */
  link?: { href: string; label: string };
  /** The picture goes first on wide windows. */
  flip?: boolean;
  /** The picture: a piece of Nett's own interface, with made-up data. */
  children: ReactNode;
}

/** What Nett does, in plain words, beside a piece of the interface that does it. */
export function Feature({ title, text, link, flip = false, children }: FeatureProps): ReactElement {
  return (
    <div className={styles.feature} data-flip={flip}>
      <div className={styles.featureCopy}>
        {title === undefined ? null : <h3 className={styles.featureTitle}>{title}</h3>}
        {text.map((paragraph) => (
          <p key={paragraph} className={styles.text}>
            {paragraph}
          </p>
        ))}
        {link === undefined ? null : <ChevronLink href={link.href}>{link.label}</ChevronLink>}
      </div>
      <div className={styles.featureVisual}>{children}</div>
    </div>
  );
}
