import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { ReactElement } from 'react';
import { ChevronLink } from '@/components/ui/chevron-link';
import styles from './home.module.css';

/**
 * Where Nett uses AI, in the approved disclosure's own words (packages/core): what it does, and
 * that it runs only after the person agrees. Nothing about AI on this website is written anywhere
 * else.
 */
export function AiUse(): ReactElement {
  return (
    <div className={styles.plain}>
      <p>{AI_DISCLOSURE.intro}</p>
      <p>{AI_DISCLOSURE.control}</p>
      <ChevronLink href="/privacy#ai">What Nett sends, and what it leaves out</ChevronLink>
    </div>
  );
}
