/**
 * Where bank and wallet logos are served, and the headers they are served with (D-050). Pure:
 * next.config.ts reads the headers from here, and the tile builds each logo's URL with logoSrc.
 */

const FOLDER = '/institutions/';

/** Every file under /institutions (next.config.ts `headers()` source). */
export const INSTITUTION_FILES_SOURCE = `${FOLDER}:file*`;

/** A logo's URL, from its file name in the registry. */
export function logoSrc(file: string): string {
  return `${FOLDER}${file}`;
}

/**
 * Logos render through <img>, which never runs scripts or loads anything, and these headers do
 * not touch that. They matter when a logo's URL is opened on its own: the file is then a document
 * on Nett's origin, so it gets nothing (no scripts, no requests, no frames, a sandbox) beyond the
 * inline styles an SVG may carry, and its type is never sniffed.
 */
export const INSTITUTION_FILE_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
];
