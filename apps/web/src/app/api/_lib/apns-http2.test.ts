// oxlint-disable-next-line import/no-nodejs-modules -- exercise the adapter in Node over loopback
import { once } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- run a real HTTP/2 peer on loopback
import { connect, createServer } from 'node:http2';
import { describe, expect, it, vi } from 'vitest';
import { apnsHttp2Fetch } from './apns-http2';

type Connect = NonNullable<Parameters<typeof apnsHttp2Fetch>[0]>;

const devicePath = `/3/device/${'e'.repeat(64)}`;
const sandbox = `https://api.sandbox.push.apple.com${devicePath}`;

function portOf(server: ReturnType<typeof createServer>): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Missing loopback address');
  return address.port;
}

describe('sandbox APNs HTTP/2', () => {
  it('sends the alert over HTTP/2 and closes the session', async () => {
    const server = createServer();
    const received: unknown[] = [];
    server.on('request', (request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        received.push(request.method, request.url, request.headers['apns-expiration'], body);
        response.writeHead(200, { 'apns-id': 'synthetic-receipt' });
        response.end();
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const session = connect(`http://127.0.0.1:${portOf(server)}`);
    const closed = once(session, 'close');
    const open = vi.fn<Connect>(() => session);
    try {
      const response = await apnsHttp2Fetch(open)(sandbox, { method: 'POST', body: '{"test":true}' });
      expect([response.status, response.headers.get('apns-id'), await response.text()]).toStrictEqual([
        200,
        'synthetic-receipt',
        '',
      ]);
      expect(received).toStrictEqual(['POST', devicePath, '0', '{"test":true}']);
      expect(open).toHaveBeenCalledExactlyOnceWith('https://api.sandbox.push.apple.com', {
        minVersion: 'TLSv1.2',
      });
      await closed;
    } finally {
      session.destroy();
      server.close();
    }
  });

  it.each([
    sandbox.replace('api.sandbox.', 'api.'),
    sandbox.replace('https:', 'http:'),
    `${sandbox}?redirect=1`,
    sandbox.replace('/3/device/', '/elsewhere/'),
  ])('refuses an out-of-scope URL without connecting', async (url) => {
    const open = vi.fn<Connect>(() => {
      throw new Error('Should never connect');
    });
    await expect(apnsHttp2Fetch(open)(url, { method: 'POST', body: '{}' })).rejects.toThrow(
      'Invalid sandbox APNs request',
    );
    expect(open).not.toHaveBeenCalled();
  });
});
