import { LEGAL_LINKS } from '@nett/core/legal-links.ts';
import { ChevronLink } from '@/components/nett/chevron-link';

/** Help and the legal pages, each a link that looks like one (D-055): the list is core's, shared with the iPhone app. */
export { LEGAL_LINKS } from '@nett/core/legal-links.ts';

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
