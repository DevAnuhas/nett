/**
 * Help and the legal pages (D-055), in one list for every app: the web links them on sign-in, in
 * Settings and on the legal and "deleted" pages; the iPhone app on sign-in, in Settings › About and
 * on its "deleted" screen (NettKit `LegalLinks`, held to this list through
 * apps/ios/scripts/export-legal-links.ts).
 */
export const LEGAL_LINKS = [
  { href: '/support', label: 'Help and support' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
] as const;

export type LegalLink = (typeof LEGAL_LINKS)[number];
