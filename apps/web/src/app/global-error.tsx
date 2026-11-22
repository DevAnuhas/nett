'use client';
import { Wordmark } from '@/components/nett/wordmark';
import { RouteError } from '@/components/nett/route-error';
import { THEME_SCRIPT } from '@/lib/theme/theme';
import './globals.css';

const THEME_SCRIPT_HTML = { __html: THEME_SCRIPT };

/**
 * The root layout itself failed. This replaces it, so it brings its own document, the global
 * styles and the same pre-paint theme script (otherwise dark-mode users get a light page).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <title>Something went wrong – nett</title>
        {/* oxlint-disable-next-line react/no-danger -- static pre-paint theme script built from constants (lib/theme), no user input */}
        <script dangerouslySetInnerHTML={THEME_SCRIPT_HTML} />
      </head>
      <body>
        <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-12">
          <Wordmark />
          <RouteError error={error} retry={retry} />
        </main>
      </body>
    </html>
  );
}
