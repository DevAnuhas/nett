/** The setup run loop: dry runs write nothing, applies settle, and a setup that never settles fails. */
import { describe, expect, it } from 'vitest';
import type { AscClient, JsonApiDocument } from '../../../../../scripts/appstore/asc-client.ts';
import { AscError } from '../../../../../scripts/appstore/asc-client.ts';
import { NETT_STORE } from '../../../../../scripts/appstore/config.ts';
import { runSetup } from '../../../../../scripts/appstore/setup.ts';

function field(body: unknown, name: string): string {
  return new RegExp(`"${name}":"(?<v>[^"]+)"`, 'u').exec(JSON.stringify(body))?.groups?.v ?? '';
}

/** App Store Connect with nothing yet; `remember` decides whether what is posted becomes visible. */
function emptyStore(remember: boolean): AscClient & { posts: string[] } {
  const posts: string[] = [];
  const bundles: { id: string; identifier: string; caps: string[] }[] = [];
  function remembered(path: string, body: unknown): void {
    if (path === '/v1/bundleIds') {
      bundles.push({ id: `b${bundles.length}`, identifier: field(body, 'identifier'), caps: [] });
    }
    if (path === '/v1/bundleIdCapabilities') {
      bundles.find((b) => b.id === field(body, 'id'))?.caps.push(field(body, 'capabilityType'));
    }
  }
  return {
    posts,
    get: async (path): Promise<JsonApiDocument> => {
      if (path === '/v1/apps') return { data: [] };
      if (path !== '/v1/bundleIds') throw new AscError(`GET ${path}`, 404, 'NOT_FOUND', '');
      return {
        data: bundles.map((b) => ({
          id: b.id,
          attributes: { identifier: b.identifier },
          relationships: {
            bundleIdCapabilities: {
              data: b.caps.map((_c, n) => ({ type: 'bundleIdCapabilities', id: `${b.id}c${n}` })),
            },
          },
        })),
        included: bundles.flatMap((b) =>
          b.caps.map((c, n) => ({
            type: 'bundleIdCapabilities',
            id: `${b.id}c${n}`,
            attributes: { capabilityType: c },
          })),
        ),
      };
    },
    post: async (path, body) => {
      posts.push(path);
      if (remember) remembered(path, body);
      return {};
    },
  };
}

function collector(): { write: (text: string) => void; text: () => string } {
  const parts: string[] = [];
  return {
    write: (text) => {
      parts.push(text);
    },
    text: () => parts.join(''),
  };
}

describe('runSetup', () => {
  it('only reads on a dry run', async () => {
    const client = emptyStore(true);
    const out = collector();
    await runSetup(client, { apply: false, write: out.write });
    expect(client.posts).toStrictEqual([]);
    expect(out.text()).toMatch(/^Dry run:/u);
  });

  it('applies round by round until only the person-made steps are left', async () => {
    const client = emptyStore(true);
    const out = collector();
    const last = await runSetup(client, { apply: true, write: out.write });
    // Round 1 registers the three bundle ids; round 2 enables their capabilities; then only the app record waits.
    expect(client.posts.filter((p) => p === '/v1/bundleIds')).toHaveLength(NETT_STORE.bundleIds.length);
    expect(last.requests).toStrictEqual([]);
    expect(last.blocked).toStrictEqual([expect.stringMatching(/app record/u)]);
  });

  it('fails loudly when App Store Connect never shows what was made', async () => {
    const client = emptyStore(false);
    const out = collector();
    await expect(runSetup(client, { apply: true, write: out.write, maxRounds: 2 })).rejects.toThrow(
      /did not settle after 2 rounds/u,
    );
  });
});
