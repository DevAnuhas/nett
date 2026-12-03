/**
 * The signed "nett" iPhone Shortcut the site serves (docs/shortcut.md). The file is built by
 * scripts/shortcut/generate.ts into public/shortcuts/ and recorded in shortcut/manifest.json; bump
 * SHORTCUT_VERSION together with it. Pure: next.config.ts reads the headers from here.
 */

export const SHORTCUT_VERSION = 3;

/** The name the shortcut gets when added: the automation runs "nett", the test link names it. */
export const SHORTCUT_NAME = 'nett';

export const SHORTCUT_FILE_PATH = `/shortcuts/nett-v${SHORTCUT_VERSION}.shortcut`;

/** Every file under /shortcuts (next.config.ts `headers()` source). */
export const SHORTCUT_FILES_SOURCE = '/shortcuts/:file*';

/**
 * Response headers for the signed file:
 * - Shortcuts declares the `com.apple.shortcut` type by the `.shortcut` extension only, with no
 *   MIME type, so the body is generic binary and the attachment's filename decides the type (and
 *   the shortcut's name, "nett").
 * - The path is versioned, so it may be cached for a year.
 */
export const SHORTCUT_FILE_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Content-Type', value: 'application/octet-stream' },
  { key: 'Content-Disposition', value: `attachment; filename="${SHORTCUT_NAME}.shortcut"` },
  { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
];
