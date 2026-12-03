import { describe, expect, it } from 'vitest';
import manifest from '../../../../../shortcut/manifest.json';
import { config } from '../../proxy';
import {
  SHORTCUT_FILES_SOURCE,
  SHORTCUT_FILE_HEADERS,
  SHORTCUT_FILE_PATH,
  SHORTCUT_NAME,
  SHORTCUT_VERSION,
} from './file';

/** The proxy's path filter as a RegExp (Next applies the matcher to the whole path). */
function proxied(path: string): boolean {
  return config.matcher.some((m) => new RegExp(`^${m}$`, 'u').test(path));
}

describe('the served Shortcut file', () => {
  it('is downloaded as nett.shortcut, as binary, cached for a year', () => {
    expect(Object.fromEntries(SHORTCUT_FILE_HEADERS.map((h) => [h.key, h.value]))).toStrictEqual({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="nett.shortcut"',
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    expect(SHORTCUT_NAME).toBe('nett');
  });

  it('serves the version the generator last built, at a versioned path under the header source', () => {
    expect({ version: SHORTCUT_VERSION, path: `apps/web/public${SHORTCUT_FILE_PATH}` }).toStrictEqual({
      version: manifest.version,
      path: manifest.signed.path,
    });
    expect(SHORTCUT_FILE_PATH).toBe(`/shortcuts/nett-v${SHORTCUT_VERSION}.shortcut`);
    expect(SHORTCUT_FILES_SOURCE.replace(':file*', '')).toBe('/shortcuts/');
  });

  it('never asks the proxy for a session on the file, and still guards pages', () => {
    expect(
      [SHORTCUT_FILE_PATH, '/shortcuts/nett-v2.shortcut', '/settings', '/onboarding'].map((p) => proxied(p)),
    ).toStrictEqual([false, false, true, true]);
  });
});
