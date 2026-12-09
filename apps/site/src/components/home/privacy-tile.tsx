import type { ReactElement } from 'react';
import { Picture } from '@/components/ui/picture';
import { cx } from '@/lib/cx';
import { SAFE } from '@/lib/illustrations';
import styles from './home.module.css';

/** The safe, one of the licensed 3D objects, on a small slab: the picture beside what Nett keeps. */
export function PrivacyTile(): ReactElement {
  return (
    <div className={cx(styles.tile, 'slab-ground')}>
      <Picture illustration={SAFE} className={styles.tilePicture} />
    </div>
  );
}
