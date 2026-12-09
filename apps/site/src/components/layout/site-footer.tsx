import type { ReactElement } from 'react';
import { Wordmark } from '@/components/brand/wordmark';
import { NewsSignup } from '@/components/news/news-signup';
import { INDEPENDENCE_LINE } from '@/lib/institutions';
import { footerGroups } from '@/lib/nav';
import { FooterLink } from './footer-link';
import styles from './footer.module.css';

interface SiteFooterProps {
  newsOpen: boolean;
  hasPosts: boolean;
}

/**
 * Every page's foot: the news signup, every link the website has (so nothing depends on the menu),
 * and under them the line that Nett is independent of every bank whose logo it shows.
 */
export function SiteFooter({ newsOpen, hasPosts }: SiteFooterProps): ReactElement {
  return (
    <footer className={styles.footer}>
      <div className="container">
        <div className={styles.grid}>
          <NewsSignup open={newsOpen} />
          <nav aria-label="Footer" className={styles.groups}>
            {footerGroups(hasPosts).map((group) => (
              <div key={group.title}>
                <h2 className={styles.groupTitle}>{group.title}</h2>
                <ul>
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <FooterLink link={link} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className={styles.base}>
          <Wordmark tone="page" />
          <p>{INDEPENDENCE_LINE}</p>
        </div>
      </div>
    </footer>
  );
}
