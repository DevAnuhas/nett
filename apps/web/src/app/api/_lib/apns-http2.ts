/** Node HTTP/2 transport for the topic-specific sandbox key. No redirects or retries. */
import 'server-only';
// oxlint-disable-next-line import/no-nodejs-modules -- server-only transport, APNs requires HTTP/2
import { connect, sensitiveHeaders } from 'node:http2';
import type { Fetch } from '@nett/app-api/apns.ts';
import { APNS_HOSTS } from '@nett/app-api/apns.ts';

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 4096;

type Connect = (origin: string, options: { minVersion: 'TLSv1.2' }) => ReturnType<typeof connect>;

export function apnsHttp2Fetch(open: Connect = connect): Fetch {
  return async (input, init) => {
    const url = new URL(input);
    if (
      url.origin !== APNS_HOSTS.development ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== '' ||
      !/^\/3\/device\/[a-f0-9]{64,200}$/u.test(url.pathname) ||
      init.method !== 'POST' ||
      typeof init.body !== 'string'
    ) {
      throw new Error('Invalid sandbox APNs request');
    }
    const { body } = init;
    const headers = new Headers(init.headers);
    headers.set('apns-expiration', '0');
    // oxlint-disable-next-line promise/avoid-new -- bridge Node HTTP/2 stream events to one bounded response
    return new Promise<Response>((resolve, reject) => {
      const session = open(url.origin, { minVersion: 'TLSv1.2' });
      let settled = false;
      const timer = setTimeout(fail, TIMEOUT_MS);
      function finish(result?: Response) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        session.destroy();
        if (result === undefined) reject(new Error('Sandbox APNs transport failed'));
        else resolve(result);
      }
      function fail() {
        finish();
      }
      session.on('error', fail);
      session.on('close', fail);
      session.on('goaway', fail);
      const request = session.request({
        ...Object.fromEntries(headers),
        ':method': 'POST',
        ':path': url.pathname,
        [sensitiveHeaders]: ['authorization'],
      });
      let status = 0;
      let apnsId: string | null = null;
      let response = '';
      request.on('response', (result) => {
        status = result[':status'] ?? 0;
        if (typeof result['apns-id'] === 'string') apnsId = result['apns-id'];
      });
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        response += chunk;
        if (Buffer.byteLength(response) > MAX_BODY_BYTES) fail();
      });
      request.on('error', fail);
      request.on('aborted', fail);
      request.on('end', () => {
        if (status < 200 || status > 599) {
          fail();
          return;
        }
        const responseHeaders = new Headers();
        if (apnsId !== null) responseHeaders.set('apns-id', apnsId);
        const bodyAllowed = status !== 204 && status !== 205 && status !== 304;
        finish(
          new Response(bodyAllowed && response !== '' ? response : null, {
            status,
            headers: responseHeaders,
          }),
        );
      });
      request.end(body);
    });
  };
}
