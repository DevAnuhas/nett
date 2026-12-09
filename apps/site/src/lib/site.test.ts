// oxlint-disable-next-line import/no-nodejs-modules -- reads the iPhone app's build setting; tests run in Node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { APP_URL, IOS_MINIMUM, MCP_URL, SITE_URL, SUPPORT_EMAIL } from './site';

const IOS_CONFIG = new URL('../../../ios/Config/Base.xcconfig', import.meta.url);

describe('the addresses the website points at', () => {
  it('puts each part of Nett on its own host of nettsavings.com', () => {
    expect([SITE_URL, APP_URL, MCP_URL]).toStrictEqual([
      'https://nettsavings.com',
      'https://app.nettsavings.com',
      'https://mcp.nettsavings.com/mcp',
    ]);
  });

  it('shows one MCP address, on Nett’s own domain', () => {
    expect(new URL(MCP_URL).hostname).toBe('mcp.nettsavings.com');
  });

  it('gives one way to reach a person, on Nett’s own domain', () => {
    expect(SUPPORT_EMAIL).toBe('support@nettsavings.com');
  });

  it('says the iOS version the app is built for, read from the app’s own setting', async () => {
    const config = await readFile(IOS_CONFIG, 'utf8');
    const target = /^IPHONEOS_DEPLOYMENT_TARGET\s*=\s*(?<major>\d+)\.\d+/mu.exec(config)?.groups?.major;
    expect(IOS_MINIMUM).toBe(target);
  });
});
