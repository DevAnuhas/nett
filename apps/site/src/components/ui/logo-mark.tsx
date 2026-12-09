import type { ReactElement } from 'react';
import { institutionLogoSrc } from '@/lib/institution-files';
import styles from './ui.module.css';

/**
 * A bank's or wallet's real logo on the white tile (D-130). Decorative: the name always sits beside
 * it. Loaded through <img> only, which runs nothing.
 */
export function LogoMark({ file }: { file: string }): ReactElement {
  return (
    <span className={styles.mark} data-kind="plate">
      {/* oxlint-disable-next-line nextjs/no-img-element -- next/image writes a style attribute, which the Content-Security-Policy refuses; a logo is a small stored file */}
      <img src={institutionLogoSrc(file)} alt="" width={40} height={40} loading="lazy" decoding="async" />
    </span>
  );
}
