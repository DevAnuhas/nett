import { describe, expect, it } from 'vitest';
import { SHORTCUT_TEST_ALERT, isShortcutTestAlert } from '@nett/core/parsers/shortcut.ts';
import { copyWhenReady, nextDeviceName, testAlertLink } from './connect';

class FakeItem {
  readonly items: Record<string, Promise<Blob>>;
  constructor(items: Record<string, Promise<Blob>>) {
    this.items = items;
  }
}

async function textOf(items: readonly FakeItem[]): Promise<string> {
  const pending = items[0]?.items['text/plain'];
  if (pending === undefined) return '';
  const blob = await pending;
  return blob.text();
}

/** A token that is still being created when the tap handler runs. */
async function later(token: string): Promise<string> {
  await Promise.resolve();
  return token;
}

/** A clipboard that records what each write put on it, failing every write when told to. */
function fakeClipboard(fail = false) {
  const written: string[] = [];
  const counts = { started: 0 };
  const write = async (items: FakeItem[]): Promise<void> => {
    counts.started += 1;
    written.push(await textOf(items));
    if (fail) throw new DOMException('Write permission denied', 'NotAllowedError');
  };
  return { written, counts, env: { clipboard: { write }, ClipboardItem: FakeItem } };
}

/** The parts of the Send a test link, as Shortcuts reads them. */
function linkParts(link: string) {
  const url = new URL(link);
  return {
    scheme: url.protocol,
    action: url.host,
    name: url.searchParams.get('name'),
    input: url.searchParams.get('input'),
    text: url.searchParams.get('text'),
    spacesEncoded: !/[ +]/u.test(link),
  };
}

describe('nextDeviceName', () => {
  it('names the first iPhone "iPhone" and the next ones by number', () => {
    expect([
      nextDeviceName([]),
      nextDeviceName(['iPhone']),
      nextDeviceName(['iphone ', 'iPhone 2']),
      nextDeviceName(['iPhone 2']),
      nextDeviceName(['Work phone', 'iPhone', 'iPhone 2', 'iPhone 4']),
    ]).toStrictEqual(['iPhone', 'iPhone 2', 'iPhone 3', 'iPhone', 'iPhone 3']);
  });
});

describe('testAlertLink', () => {
  it('runs the "nett" shortcut with the test alert as text, encoded for a URL', () => {
    expect(linkParts(testAlertLink())).toStrictEqual({
      scheme: 'shortcuts:',
      action: 'run-shortcut',
      name: 'nett',
      input: 'text',
      text: SHORTCUT_TEST_ALERT,
      spacesEncoded: true,
    });
    expect(isShortcutTestAlert(SHORTCUT_TEST_ALERT)).toBe(true);
  });
});

describe('copyWhenReady', () => {
  it('starts the clipboard write inside the tap, before the token exists, and copies it when it does', async () => {
    const fake = fakeClipboard();
    const copying = copyWhenReady(later('nett_dev_SYNTHETIC'), fake.env);
    // Called synchronously, while the token is still pending.
    expect(fake.counts.started).toBe(1);
    await expect(copying).resolves.toBe(true);
    expect(fake.written).toStrictEqual(['nett_dev_SYNTHETIC']);
  });

  it('reports false when the browser refuses, has no async clipboard, or the token never comes', async () => {
    const refused = fakeClipboard(true);
    const ok = fakeClipboard();
    const results = await Promise.all([
      copyWhenReady(Promise.resolve('t'), refused.env),
      copyWhenReady(Promise.resolve('t'), { clipboard: ok.env.clipboard }),
      copyWhenReady(Promise.resolve('t'), {}),
      copyWhenReady(Promise.reject(new Error('not created')), ok.env),
    ]);
    expect(results).toStrictEqual([false, false, false, false]);
  });
});

describe('copyWhenReady when the token never comes', () => {
  /** A clipboard that refuses at once, before reading what it was given (as a browser may). */
  const refusesUnread = {
    clipboard: {
      write: async (): Promise<void> => {
        await Promise.resolve();
        throw new DOMException('Document is not focused', 'NotAllowedError');
      },
    },
    ClipboardItem: FakeItem,
  };

  it('leaves no unhandled rejection: the caller shows the failure, not the console', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', record);
    try {
      const results = await Promise.all([
        copyWhenReady(Promise.reject(new Error('not created')), {}),
        copyWhenReady(Promise.reject(new Error('not created')), refusesUnread),
      ]);
      // Unhandled rejections are reported once the current task ends.
      // oxlint-disable-next-line promise/avoid-new -- one macrotask, after which Node reports them
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      expect({ results, unhandled }).toStrictEqual({ results: [false, false], unhandled: [] });
    } finally {
      process.off('unhandledRejection', record);
    }
  });
});
