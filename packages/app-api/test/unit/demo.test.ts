/**
 * "Explore the demo" (docs/ios/API.md "Demo"): the one route nobody signs in for. These are its
 * answers that come before the database: the pool points at a closed port, so a test that reached
 * it would get a 500, not the status it expects. The demo account's own answer (the token, its
 * audit row) is in test/db/demo.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import type { MintedSignIn } from '@nett/server/platform/auth-admin.ts';
import { DEMO_UNAVAILABLE_MESSAGE } from '@nett/core/demo-words.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import type { AppApiOptions } from '../../src/handler.ts';
import { jwtKit } from './jwt-kit.ts';

const DEMO_EMAIL = 'demo@example.test';
const PATH = 'http://localhost/app/v1/demo/session';

interface Setup {
  handler: (req: Request) => Promise<Response>;
  asked: string[];
  errors: unknown[];
}

/** The handler with an Auth Admin that mints `minted` (or throws it), or with no demo at all. */
async function setup(minted: MintedSignIn | Error | null): Promise<Setup> {
  const kit = await jwtKit();
  const asked: string[] = [];
  const errors: unknown[] = [];
  const demo: AppApiOptions['demo'] =
    minted === null
      ? undefined
      : {
          email: DEMO_EMAIL,
          // Its own pool, also closed: these answers come before any query.
          sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
          authAdmin: {
            mintSignIn: async (email) => {
              asked.push(email);
              if (minted instanceof Error) throw minted;
              return minted;
            },
          },
        };
  const handler = createAppApiHandler({
    sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
    auth: kit.auth,
    onError: (error) => {
      errors.push(error);
    },
    demo,
  });
  return { handler, asked, errors };
}

/** A minted sign-in for an account GoTrue says it just created: never the seeded demo. */
const SIGNUP: MintedSignIn = {
  userId: '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d',
  tokenHash: 'synthetic-must-not-leak',
  verificationType: 'signup',
};

async function errorOf(res: Response): Promise<{ code: string; message: string }> {
  const body: unknown = await res.json();
  const error: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null;
  return {
    code: String(typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : ''),
    message: String(typeof error === 'object' && error !== null ? Reflect.get(error, 'message') : ''),
  };
}

function post(init: RequestInit = {}): Request {
  return new Request(PATH, { method: 'POST', ...init });
}

describe('the demo session route (POST /v1/demo/session) before the database', () => {
  it("says the demo isn't available, in the web's words, when the function has no demo", async () => {
    const { handler, errors } = await setup(null);
    const res = await handler(post());
    expect(res.status).toBe(409);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(errorOf(res)).resolves.toStrictEqual({
      code: 'conflict',
      message: DEMO_UNAVAILABLE_MESSAGE,
    });
    expect(errors).toStrictEqual([]);
  });

  it('never asks for a sign-in: a bearer is not checked, so a bad one is no 401', async () => {
    const { handler } = await setup(null);
    const res = await handler(post({ headers: { authorization: 'Bearer not-a-token' } }));
    expect(res.status).toBe(409);
    expect(res.headers.get('www-authenticate')).toBeNull();
  });

  it('refuses a body with 400 before minting anything, and never echoes it', async () => {
    const { handler, asked } = await setup(SIGNUP);
    const res = await handler(
      post({ headers: { 'content-type': 'application/json' }, body: '{"email":"someone@example.test"}' }),
    );
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error).toStrictEqual({ code: 'invalid_input', message: 'Send no body.' });
    expect(asked).toStrictEqual([]);
  });

  it('refuses a declared body of any size with 400, not 413', async () => {
    const { handler, asked } = await setup(SIGNUP);
    const res = await handler(post({ headers: { 'content-length': String(64 * 1024 + 1) } }));
    expect(res.status).toBe(400);
    await expect(errorOf(res)).resolves.toMatchObject({ code: 'invalid_input' });
    expect(asked).toStrictEqual([]);
  });

  it('refuses a body sent without a length (a stream) with 400', async () => {
    const { handler, asked } = await setup(SIGNUP);
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('x'));
        controller.close();
      },
    });
    const res = await handler(new Request(PATH, { method: 'POST', body, duplex: 'half' } as RequestInit));
    expect(res.status).toBe(400);
    expect(asked).toStrictEqual([]);
  });

  it('answers 405 with Allow for any method but POST', async () => {
    const { handler } = await setup(null);
    const res = await handler(new Request(PATH));
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });

  it("answers 503 in the web's words when Auth cannot mint, and logs the failure once", async () => {
    const failure = new Error('auth admin generate link failed: 500');
    const { handler, asked, errors } = await setup(failure);
    const res = await handler(post());
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    await expect(errorOf(res)).resolves.toStrictEqual({
      code: 'unavailable',
      message: DEMO_UNAVAILABLE_MESSAGE,
    });
    expect(asked).toStrictEqual([DEMO_EMAIL]);
    expect(errors).toStrictEqual([failure]);
  });

  it('refuses an account GoTrue just created for the demo email with 409, and hands over no token', async () => {
    const { handler, asked, errors } = await setup(SIGNUP);
    const res = await handler(post());
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).not.toContain(SIGNUP.tokenHash);
    expect(JSON.parse(text)).toStrictEqual({
      error: { code: 'conflict', message: DEMO_UNAVAILABLE_MESSAGE },
    });
    expect(asked).toStrictEqual([DEMO_EMAIL]);
    expect(errors).toStrictEqual([]);
  });
});
