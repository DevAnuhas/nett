/**
 * The website's two families (docs/design/tokens.md). Outfit carries headlines, titles and amounts,
 * in the three weights the design system loads. Inter carries text, headings in lists included.
 *
 * next/font serves both from the site's own origin, with a metric-matched fallback so nothing
 * shifts when they arrive. Each sets the variable the generated tokens point at.
 */
import { Inter, Outfit } from 'next/font/google';

export const outfit = Outfit({
  subsets: ['latin'],
  weight: ['300', '400', '600'],
  variable: '--nett-font-outfit',
  display: 'swap',
});

export const inter = Inter({ subsets: ['latin'], variable: '--nett-font-text', display: 'swap' });
