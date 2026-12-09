import type { ReactElement } from 'react';
import styles from './phone.module.css';

/**
 * How far through the pay cycle today is. Drawn as two lines in an SVG, so the amount filled comes
 * from the data as an attribute: nothing on the website may carry a style attribute.
 */
export function CycleTrack({ percent }: { percent: number }): ReactElement {
  return (
    <svg className={styles.track} viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
      <line className={styles.trackGround} x1="0" y1="5" x2="100" y2="5" />
      <line className={styles.trackFill} x1="0" y1="5" x2={percent} y2="5" />
    </svg>
  );
}
