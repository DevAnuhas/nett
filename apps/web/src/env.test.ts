import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoConfigured, uiFixturesEnabled } from './env.ts';

describe('uiFixturesEnabled', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is off unless asked for', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NETT_UI_FIXTURES', '');
    expect(uiFixturesEnabled()).toBe(false);
  });

  it('turns on in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    expect(uiFixturesEnabled()).toBe(true);
  });

  it('can never be enabled in production (it bypasses auth)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    expect(uiFixturesEnabled()).toBe(false);
  });
});

describe('demoConfigured', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('needs both credentials', () => {
    vi.stubEnv('DEMO_USER_EMAIL', 'demo@example.com');
    vi.stubEnv('DEMO_USER_PASSWORD', '');
    expect(demoConfigured()).toBe(false);
    vi.stubEnv('DEMO_USER_PASSWORD', 'synthetic-password-1');
    expect(demoConfigured()).toBe(true);
  });
});
