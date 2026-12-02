import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { HydrationMarker } from '@/components/shell/hydration-marker';
import { ServiceWorkerRegistrar } from '@/components/shell/service-worker-registrar';
import { ThemeSync } from '@/components/shell/theme-sync';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { THEME_COLORS, THEME_SCRIPT } from '@/lib/theme/theme';
import './globals.css';

/*
 * Inter, not Geist: Inter's optical-size axis gives the 52 px hero number a tight display cut
 * and 12 px chips a sturdier text cut automatically, and its tabular figures and true minus
 * sign hold up on low-density Android screens. Geist has no opsz axis.
 */
const inter = Inter({ subsets: ['latin'], axes: ['opsz'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'nett', template: '%s – nett' },
  description: 'Your bank SMS and statements, reconciled to the cent.',
  applicationName: 'nett',
  appleWebApp: { capable: true, title: 'nett', statusBarStyle: 'default' },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: THEME_COLORS.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLORS.dark },
  ],
};

const THEME_SCRIPT_HTML = { __html: THEME_SCRIPT };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" data-theme="light" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* oxlint-disable-next-line react/no-danger -- static pre-paint theme script built from constants (lib/theme), no user input */}
        <script dangerouslySetInnerHTML={THEME_SCRIPT_HTML} />
      </head>
      <body>
        <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
        <Toaster />
        <ThemeSync />
        <ServiceWorkerRegistrar />
        <HydrationMarker />
      </body>
    </html>
  );
}
