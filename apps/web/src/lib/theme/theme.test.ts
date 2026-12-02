// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true } }
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePreference, resolveTheme, THEME_SCRIPT, THEME_STORAGE_KEY } from './theme.ts';

/** Executes the script the way the browser does: as an inline <script> in <head>. */
function runThemeScript(): void {
  const script = document.createElement('script');
  script.textContent = THEME_SCRIPT;
  document.head.append(script);
  script.remove();
}

function stubSystemDark(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), media: query }));
}

describe('theme preference', () => {
  it('parses only known values', () => {
    expect(parsePreference('dark')).toBe('dark');
    expect(parsePreference('light')).toBe('light');
    expect(parsePreference('blue')).toBe('system');
    expect(parsePreference(null)).toBe('system');
  });

  it('resolves system against the OS', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('pre-paint theme script', () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.theme;
  });

  it('follows the OS by default', () => {
    stubSystemDark(true);
    runThemeScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('honours a stored choice over the OS', () => {
    stubSystemDark(true);
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    runThemeScript();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('falls back to light when storage or media queries throw', () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('blocked');
    });
    runThemeScript();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
