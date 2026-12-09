import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import { isExternal } from '@/lib/links';

interface SiteLinkProps {
  /** A path on the website, or a full address that leaves it (the web app, a regulator, mailto:). */
  href: string;
  className?: string;
  /** Marks the link to the page the reader is on. */
  current?: boolean;
  /** The link's name, when its content is not words (the wordmark). */
  label?: string;
  onClick?: () => void;
  children: ReactNode;
}

/**
 * Every link on the website goes through here. A path is a client route, never prefetched: each
 * page is rendered per request (D-159), so prefetching every link in view would render pages nobody
 * opens. A full address is a plain anchor with `rel="noreferrer"`, so the other site is not told where the reader came from.
 */
export function SiteLink({
  href,
  className,
  current = false,
  label,
  onClick,
  children,
}: SiteLinkProps): ReactElement {
  if (isExternal(href)) {
    return (
      <a className={className} href={href} aria-label={label} rel="noreferrer" onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <Link
      className={className}
      href={href}
      prefetch={false}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}
