'use client';
import { Menu, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { SiteLink } from '@/components/ui/site-link';
import { isCurrent } from '@/lib/nav';
import type { NavLink } from '@/lib/nav';
import styles from './header.module.css';

/**
 * The header's links on a phone, "Sign in" among them: one button that opens them in a panel. Closes
 * on a link, on Escape and on a second press. Without JavaScript the button does nothing, and the footer carries every
 * link.
 */
export function MobileMenu({ links }: { links: readonly NavLink[] }): ReactElement {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const panelId = useId();

  const toggle = useCallback(() => {
    setOpen((current) => !current);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeOnEscape = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    setOpen(false);
    // The panel hides under the focused link; focus goes back to the button that opened it.
    buttonRef.current?.focus();
  }, []);

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape closes the menu from the button or any link inside it; the wrapper itself is not a control
    <div className={styles.menu} onKeyDown={closeOnEscape}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.menuButton}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? 'Close menu' : 'Open menu'}
        onClick={toggle}
      >
        {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
      </button>
      <nav id={panelId} aria-label="Main" className={styles.panel} hidden={!open}>
        <ul>
          {links.map((link) => (
            <li key={link.href}>
              <SiteLink
                href={link.href}
                className={styles.panelLink}
                current={isCurrent(link.href, pathname)}
                onClick={close}
              >
                {link.label}
              </SiteLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
