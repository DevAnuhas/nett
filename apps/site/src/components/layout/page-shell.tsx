import type { ReactElement, ReactNode } from 'react';
import styles from './layout.module.css';
import { Sheet } from './sheet';
import { Slab } from './slab';

interface PageShellProps {
  /** The page's one h1, on the slab. */
  title: string;
  /** One line of support under it. */
  lead: string;
  /** One column of reading (a guide, a post, a legal page), starting where the header does. */
  narrow?: boolean;
  /** A few words above the title, on the slab: a post's day, or a state such as "Draft". */
  kicker?: string;
  children: ReactNode;
}

/** Every page but Home: a title and one line on the slab, then the sheet. */
export function PageShell({ title, lead, narrow = false, kicker, children }: PageShellProps): ReactElement {
  return (
    <main id="main" className={styles.main}>
      <Slab>
        <div className="container">
          <div className={styles.titleBlock}>
            {kicker === undefined ? null : <p className={styles.kicker}>{kicker}</p>}
            <h1 className={styles.title}>{title}</h1>
            <p className={styles.lead}>{lead}</p>
          </div>
        </div>
      </Slab>
      <Sheet>
        <div className="container">
          <div className={narrow ? styles.reading : undefined}>{children}</div>
        </div>
      </Sheet>
    </main>
  );
}
