import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import styles from './ui.module.css';

type PlateMarkProps = { letters: string; icon?: undefined } | { icon: LucideIcon; letters?: undefined };

/**
 * Letters or a glyph in ink on the white tile (D-130): a bank without a logo, a person, cash.
 * Decorative: the name always sits beside it.
 */
export function PlateMark({ letters, icon: Icon }: PlateMarkProps): ReactElement {
  if (Icon !== undefined) {
    return (
      <span className={styles.mark} data-kind="plate" aria-hidden="true">
        <Icon strokeWidth={2.25} />
      </span>
    );
  }
  return (
    <span className={styles.mark} data-kind="plate" data-letters={letters.length} aria-hidden="true">
      {letters}
    </span>
  );
}
