import { ChevronLink } from '@/components/nett/chevron-link';

/** Help and the legal pages, each a link that looks like one (D-055). Sign-in, Settings and the legal pages show it. */
export const LEGAL_LINKS = [
  { href: '/support', label: 'Help and support' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
] as const;

export function LegalLinks() {
  return (
    <nav aria-label="Help and legal" className="flex flex-wrap gap-x-5">
      {LEGAL_LINKS.map((link) => (
        <ChevronLink key={link.href} href={link.href}>
          {link.label}
        </ChevronLink>
      ))}
    </nav>
  );
}
