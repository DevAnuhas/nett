import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import type { CategoryColor } from '@nett/tokens';
import styles from './ui.module.css';

interface CategoryMarkProps {
  color: CategoryColor;
  icon: LucideIcon;
}

/** A category's glyph in white on the tile, filled with the category's colour. No initials, no dots. */
export function CategoryMark({ color, icon: Icon }: CategoryMarkProps): ReactElement {
  return (
    <span className={styles.mark} data-kind="category" data-color={color}>
      <Icon aria-hidden="true" strokeWidth={2.25} />
    </span>
  );
}
