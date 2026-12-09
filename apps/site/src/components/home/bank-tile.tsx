import type { ReactElement } from 'react';
import { LogoMark } from '@/components/ui/logo-mark';
import { PlateMark } from '@/components/ui/plate-mark';
import type { SiteInstitution } from '@/lib/institutions';
import styles from './home.module.css';

/** A bank or wallet on its tile, with its name: its logo, or its letters where it has none. */
export function BankTile({ institution }: { institution: SiteInstitution }): ReactElement {
  const { mark, name } = institution;
  return (
    <li className={styles.bank}>
      {mark.kind === 'logo' ? <LogoMark file={mark.file} /> : <PlateMark letters={mark.text} />}
      {name}
    </li>
  );
}
