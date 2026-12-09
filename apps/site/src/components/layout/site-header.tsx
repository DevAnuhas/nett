import type { ReactElement } from 'react';
import { Wordmark } from '@/components/brand/wordmark';
import { ButtonLink } from '@/components/ui/button-link';
import { SiteLink } from '@/components/ui/site-link';
import { DOWNLOAD_LINK, SIGN_IN_LINK, mainLinks, menuLinks } from '@/lib/nav';
import styles from './header.module.css';
import { MobileMenu } from './mobile-menu';
import { SiteNav } from './site-nav';

/**
 * The same header on every page, over the slab: the mark and the name, the links, "Sign in" (which
 * goes to the web app) and "Get Nett". On a phone the links fold into one menu and "Get Nett" stays.
 *
 * "Get Nett" is a quiet control here: the one mint button of a page belongs to the page.
 */
export function SiteHeader({ hasPosts }: { hasPosts: boolean }): ReactElement {
  const links = mainLinks(hasPosts);
  return (
    <header className={`${styles.header} on-slab`}>
      <div className={`container ${styles.bar}`}>
        <SiteLink href="/" className={styles.home} label="Nett home">
          <Wordmark tone="slab" />
        </SiteLink>
        <SiteNav links={links} />
        <div className={styles.actions}>
          <SiteLink href={SIGN_IN_LINK.href} className={`${styles.navLink} ${styles.signIn}`}>
            {SIGN_IN_LINK.label}
          </SiteLink>
          <ButtonLink href={DOWNLOAD_LINK.href} variant="slabControl">
            {DOWNLOAD_LINK.label}
          </ButtonLink>
          <MobileMenu links={menuLinks(hasPosts)} />
        </div>
      </div>
    </header>
  );
}
