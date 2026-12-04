import Link from 'next/link';

interface InlineLinkProps {
  /** An in-app path ('/privacy#deletion') or a full https URL (opened as a plain link). */
  href: string;
  children: string;
}

/** A link inside a sentence on a legal page: the accent colour and an underline, so it reads as one (D-055). */
export function InlineLink({ href, children }: InlineLinkProps) {
  const className = 'font-medium text-positive underline underline-offset-4';
  return href.startsWith('https://') ? (
    <a className={className} href={href} rel="noreferrer">
      {children}
    </a>
  ) : (
    <Link className={className} href={href}>
      {children}
    </Link>
  );
}
