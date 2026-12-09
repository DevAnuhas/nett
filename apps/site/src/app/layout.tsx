import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactElement } from 'react';
import { SLAB } from '@nett/tokens';
import { SiteFooter } from '@/components/layout/site-footer';
import { SiteHeader } from '@/components/layout/site-header';
import { diskSource, hasPublishedPosts } from '@/lib/blog/posts';
import { NEWS_SIGNUP_OPEN } from '@/lib/news/contract';
import { SITE_URL } from '@/lib/site';
import { inter, outfit } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'Nett: every rupee, accounted for', template: '%s – Nett' },
  description:
    'Nett reads your bank texts and statements, checks every balance to the cent, and shows what is safe to spend until payday.',
  applicationName: 'Nett',
  formatDetection: { telephone: false, email: false, address: false },
  alternates: { canonical: './' },
  openGraph: { type: 'website', siteName: 'Nett', locale: 'en_LK' },
};

/** The browser's own chrome takes the slab's colour: every page opens on it, in both themes. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: SLAB.groundTop,
};

/**
 * The frame of every page: the header over the slab, the page, the footer. No sign-in, no session,
 * no cookie, no key, no analytics.
 *
 * `connection()` makes every page render per request. The Content-Security-Policy carries a nonce
 * made for each request (proxy.ts), which a page built ahead of time could not hold (D-159).
 */
export default async function RootLayout({ children }: LayoutProps<'/'>): Promise<ReactElement> {
  await connection();
  const hasPosts = await hasPublishedPosts(diskSource());
  return (
    <html lang="en" className={`${outfit.variable} ${inter.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <SiteHeader hasPosts={hasPosts} />
        {children}
        <SiteFooter newsOpen={NEWS_SIGNUP_OPEN} hasPosts={hasPosts} />
      </body>
    </html>
  );
}
