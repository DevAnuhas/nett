/**
 * The PDF function's endpoint and its client (docs/learned-formats.md §7.1, D-135), with real
 * Requests: the client reaches the handler through an in-process fetch, so what one sends is what
 * the other reads. Every refusal, the derived key, a password used once and found in nothing
 * returned, and an answer the client doesn't trust. Synthetic statements only.
 */
import { describe, expect, it } from 'vitest';
import type { TableResult } from '@nett/core/formats/table.ts';
import {
  httpPdfReader,
  parsePdfTableResult,
  PdfReaderUnavailableError,
  statementFilesKey,
  statementFilesReader,
  statementFilesUrl,
  WORKER_LIMIT_STATUS,
} from '../../../src/platform/statement-files-client.ts';
import {
  createStatementFilesHandler,
  STATEMENT_FILES_LIMITS,
} from '../../../src/platform/statement-files-http.ts';
import type { StatementFilesDeps } from '../../../src/platform/statement-files-http.ts';
import { OCTOBER, statementPdf } from '../../../../core/test/formats/support/statement-pdfs.ts';

const FUNCTION_URL = 'http://functions.test/functions/v1/statement-files';
const PASSWORD = 'Sample-Pass-2026';

/** A fetch that hands each request to the handler, keeping what it was asked. */
function throughHandler(deps: StatementFilesDeps): { send: typeof fetch; requests: Request[] } {
  const handler = createStatementFilesHandler(deps);
  const requests: Request[] = [];
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    return handler(request);
  };
  return { send, requests };
}

function formWith(parts: { pdf?: Uint8Array | string; password?: string }): FormData {
  const form = new FormData();
  if (parts.pdf !== undefined) {
    const blob =
      typeof parts.pdf === 'string' ? new Blob([parts.pdf]) : new Blob([new Uint8Array(parts.pdf)]);
    form.set('pdf', blob, 'statement.pdf');
  }
  if (parts.password !== undefined) form.set('password', parts.password);
  return form;
}

async function post(
  deps: StatementFilesDeps,
  init: { key?: string; body?: BodyInit; headers?: Record<string, string>; method?: string },
): Promise<Response> {
  const handler = createStatementFilesHandler(deps);
  return handler(
    new Request(FUNCTION_URL, {
      method: init.method ?? 'POST',
      headers: {
        ...(init.key === undefined ? {} : { authorization: `Bearer ${init.key}` }),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: init.body }),
    }),
  );
}

describe('the derived key', () => {
  it('is the same for the same secret key, differs for another, and is not the secret key', async () => {
    const a = await statementFilesKey('sample-secret-key-1');
    await expect(statementFilesKey('sample-secret-key-1')).resolves.toBe(a);
    await expect(statementFilesKey('sample-secret-key-2')).resolves.not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('names the function under the project URL', () => {
    expect(statementFilesUrl('https://sample.supabase.test/')).toBe(
      'https://sample.supabase.test/functions/v1/statement-files',
    );
  });
});

describe('the PDF function', () => {
  it('reads a PDF sent by the client into the table the in-process reader gives', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const { send } = throughHandler({ keys: [key] });
    const read = await httpPdfReader({ url: FUNCTION_URL, key }, send)(statementPdf(OCTOBER), {});
    expect(read).toMatchObject({ ok: true, table: { container: 'pdf_text', reader: 'pdf-1' } });
  });

  it('opens a locked PDF with the password sent in the body, never a header or the URL', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const { send, requests } = throughHandler({ keys: [key] });
    const locked = statementPdf(OCTOBER, { encrypt: { method: 'aes-256', userPassword: PASSWORD } });
    const reader = httpPdfReader({ url: FUNCTION_URL, key }, send);
    await expect(reader(locked, {})).resolves.toMatchObject({ ok: false, error: 'pdf', failure: 'locked' });
    const read = await reader(locked, { password: PASSWORD });
    expect(read.ok).toBe(true);
    const sent = requests.map((r) => `${r.url} ${JSON.stringify([...r.headers])}`).join('\n');
    expect([sent.includes(PASSWORD), JSON.stringify(read).includes(PASSWORD)]).toStrictEqual([false, false]);
  });

  it('accepts a key derived from any project secret the function holds', async () => {
    // The web derives from its secret key, the app API and MCP from their functions' storage key:
    // the function accepts either, so the two setups of a project's secrets both work.
    const [storage, project] = await Promise.all([
      statementFilesKey('sample-storage-key'),
      statementFilesKey('sample-default-key'),
    ]);
    const body = formWith({ pdf: statementPdf(OCTOBER) });
    await expect(post({ keys: [storage, project] }, { body, key: project })).resolves.toHaveProperty(
      'status',
      200,
    );
  });

  it('refuses a caller without the key, and answers 503 when it has none', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const body = formWith({ pdf: statementPdf(OCTOBER) });
    await expect(post({ keys: [key] }, { body })).resolves.toHaveProperty('status', 401);
    await expect(post({ keys: [key] }, { body, key: 'sample-secret-key' })).resolves.toHaveProperty(
      'status',
      401,
    );
    await expect(post({ keys: [] }, { body, key })).resolves.toHaveProperty('status', 503);
  });

  it.each([
    {
      name: 'over the limit',
      give: (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(new Uint8Array(STATEMENT_FILES_LIMITS.maxBodyBytes + 1));
      },
    },
    {
      name: 'that errors',
      give: (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.error(new Error('the body was read'));
      },
    },
  ])('refuses a wrong key with 401 before reading a body $name, never pulling it', async ({ give }) => {
    // The key is checked before the body: a caller without it can't make the function read anything.
    const key = await statementFilesKey('sample-secret-key');
    const pulls: number[] = [];
    // highWaterMark 0: the stream is pulled only when someone reads it, never to fill a queue.
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          pulls.push(1);
          give(controller);
        },
      },
      { highWaterMark: 0 },
    );
    // A streamed body needs `duplex` in Node; the DOM's RequestInit type doesn't name it yet.
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: { authorization: 'Bearer not-the-key', 'content-type': 'multipart/form-data; boundary=x' },
      body,
      duplex: 'half',
    };
    const response = await createStatementFilesHandler({ keys: [key] })(new Request(FUNCTION_URL, init));
    expect({ status: response.status, pulls: pulls.length }).toStrictEqual({ status: 401, pulls: 0 });
  });

  it.each([
    { name: 'a GET', init: { method: 'GET' }, status: 405 },
    { name: 'JSON', init: { body: '{}', headers: { 'content-type': 'application/json' } }, status: 415 },
    { name: 'a form without a pdf', init: { body: formWith({ password: PASSWORD }) }, status: 400 },
    { name: 'a file that isn’t a PDF', init: { body: formWith({ pdf: 'Date,Amount\n' }) }, status: 400 },
    {
      name: 'an empty password',
      init: { body: formWith({ pdf: statementPdf(OCTOBER), password: '' }) },
      status: 400,
    },
    {
      name: 'a password over 128 characters',
      init: { body: formWith({ pdf: statementPdf(OCTOBER), password: 'x'.repeat(129) }) },
      status: 400,
    },
  ])('refuses $name with $status, reading nothing', async ({ init, status }) => {
    const key = await statementFilesKey('sample-secret-key');
    const reads: number[] = [];
    const response = await post(
      {
        keys: [key],
        read: async () => {
          reads.push(1);
          return { ok: false, error: 'pdf', failure: 'unreadable', detail: 'unused' };
        },
      },
      { key, ...init },
    );
    expect({ status: response.status, reads: reads.length }).toStrictEqual({ status, reads: 0 });
  });

  it('refuses a body over the limit with 413', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const big = new Uint8Array(STATEMENT_FILES_LIMITS.maxBodyBytes + 1);
    big.set(new TextEncoder().encode('%PDF-1.7'));
    await expect(post({ keys: [key] }, { key, body: formWith({ pdf: big }) })).resolves.toHaveProperty(
      'status',
      413,
    );
  });

  it('answers 500 naming only the error when the read throws, never the password', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const logged: string[] = [];
    const response = await post(
      {
        keys: [key],
        read: async (_bytes, opts) => {
          throw new Error(`boom ${JSON.stringify(opts)}`);
        },
        onError: (name) => {
          logged.push(name);
        },
      },
      { key, body: formWith({ pdf: statementPdf(OCTOBER), password: PASSWORD }) },
    );
    expect(response.status).toBe(500);
    const text = await response.text();
    expect([text.includes(PASSWORD), logged]).toStrictEqual([false, ['Error']]);
  });
});

/** What Supabase answers when a worker ran out of CPU or memory. */
const exhausted: typeof fetch = async () => new Response('worker limit', { status: WORKER_LIMIT_STATUS });

/** A function whose first worker was stopped (546), then reached as `reach` reaches it. */
function stoppedOnce(reach: typeof fetch): typeof fetch {
  let stopped = false;
  return async (input, init) => {
    if (stopped) return reach(input, init);
    stopped = true;
    return exhausted(input, init);
  };
}

describe('httpPdfReader', () => {
  const target = { url: FUNCTION_URL, key: 'k' };

  it('reads a file that exhausts a worker twice as an unreadable PDF', async () => {
    const calls: number[] = [];
    const send: typeof fetch = async (input, init) => {
      calls.push(1);
      return exhausted(input, init);
    };
    await expect(httpPdfReader(target, send)(statementPdf(OCTOBER), {})).resolves.toStrictEqual({
      ok: false,
      error: 'pdf',
      failure: 'unreadable',
      detail: 'the reader ran out of resources',
    });
    expect(calls).toHaveLength(2);
  });

  it('sends the PDF once more when its worker was stopped, as another file may have exhausted it', async () => {
    // Another person's hostile file can stop the worker this PDF landed on: one more try reads it.
    const key = await statementFilesKey('sample-secret-key');
    const { send: reach } = throughHandler({ keys: [key] });
    await expect(
      httpPdfReader({ url: FUNCTION_URL, key }, stoppedOnce(reach))(statementPdf(OCTOBER), {}),
    ).resolves.toMatchObject({
      ok: true,
      table: { container: 'pdf_text' },
    });
  });

  it.each([
    { name: 'no key in this function', target: null, send: async () => Response.json({}) },
    {
      name: 'an unreachable function',
      target,
      send: async () => {
        throw new TypeError('fetch failed');
      },
    },
    { name: 'a 500', target, send: async () => Response.json({ error: 'internal' }, { status: 500 }) },
    { name: 'an answer that isn’t JSON', target, send: async () => new Response('<html>') },
    {
      name: 'a table that isn’t a PDF’s',
      target,
      send: async () => Response.json({ ok: true, table: { container: 'csv', sheets: [] } }),
    },
  ])('throws for $name, so the person is told to try again', async (c) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each double answers like fetch
    const send = c.send as unknown as typeof fetch;
    await expect(httpPdfReader(c.target, send)(statementPdf(OCTOBER), {})).rejects.toBeInstanceOf(
      PdfReaderUnavailableError,
    );
  });
});

describe('statementFilesReader', () => {
  it('calls the PDF function under the project URL with the key derived from the secret key', async () => {
    const key = await statementFilesKey('sample-secret-key');
    const { send, requests } = throughHandler({ keys: [key] });
    const read = statementFilesReader('http://functions.test/', 'sample-secret-key', send);
    await expect(read(statementPdf(OCTOBER), {})).resolves.toMatchObject({ ok: true });
    await expect(read(statementPdf(OCTOBER), {})).resolves.toMatchObject({ ok: true });
    expect(requests.map((r) => [r.url, r.headers.get('authorization')])).toStrictEqual([
      [FUNCTION_URL, `Bearer ${key}`],
      [FUNCTION_URL, `Bearer ${key}`],
    ]);
  });

  it.each([
    ['no secret key', null],
    ['an empty one', ''],
    ['a blank one', '   '],
  ])('throws for every PDF with %s, calling nothing', async (_, secret) => {
    const { send, requests } = throughHandler({ keys: [] });
    await expect(
      statementFilesReader('http://functions.test', secret, send)(statementPdf(OCTOBER), {}),
    ).rejects.toBeInstanceOf(PdfReaderUnavailableError);
    expect(requests).toStrictEqual([]);
  });
});

describe('parsePdfTableResult', () => {
  const table: TableResult = {
    ok: true,
    table: {
      container: 'pdf_text',
      delimiter: null,
      date1904: false,
      reader: 'pdf-1',
      sheets: [[['Date', 'Amount']]],
      pdf: { pageStarts: [0], headingRow: 0, unclearRows: [], pageTotalRows: [], dropped: [] },
    },
  };

  it('takes a PDF table and a PDF refusal as they are', () => {
    expect(parsePdfTableResult(table)).toStrictEqual(table);
    const refusal = { ok: false, error: 'pdf', failure: 'scan', detail: 'page 1' };
    expect(parsePdfTableResult(refusal)).toStrictEqual(refusal);
  });

  it.each([
    { name: 'an unknown failure', value: { ok: false, error: 'pdf', failure: 'other', detail: '' } },
    { name: 'a number in a cell', value: { ...table, table: { ...table.table, sheets: [[[1]]] } } },
    { name: 'two sheets', value: { ...table, table: { ...table.table, sheets: [[], []] } } },
    { name: 'an extra field', value: { ...table, extra: true } },
  ])('refuses $name', ({ value }) => {
    expect(parsePdfTableResult(value)).toBeNull();
  });
});
