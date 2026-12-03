import { describe, expect, it } from 'vitest';
import { INSTITUTIONS } from '@nett/core/institutions.ts';
import { INSTITUTION_FILE_HEADERS, INSTITUTION_FILES_SOURCE, logoSrc } from './files';

/** The URL of every logo the registry names. */
function logoUrls(): string[] {
  return INSTITUTIONS.flatMap((i) => (i.logo === null ? [] : [logoSrc(i.logo)]));
}

describe('institution logo files', () => {
  it('lock a logo opened on its own into a document that can run, load and frame nothing', () => {
    expect(Object.fromEntries(INSTITUTION_FILE_HEADERS.map((h) => [h.key, h.value]))).toStrictEqual({
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('cover every path a logo is served from', () => {
    const folder = INSTITUTION_FILES_SOURCE.replace(':file*', '');
    const outside = logoUrls().filter((src) => !src.startsWith(folder));
    expect(folder).toBe('/institutions/');
    expect(outside).toStrictEqual([]);
  });
});
