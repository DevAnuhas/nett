import 'server-only';
/* oxlint-disable import/no-nodejs-modules -- Node HTTPS must connect to the checked DNS address while verifying the original host. */
import { Resolver } from 'node:dns/promises';
import { get } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIPv4 } from 'node:net';
/* oxlint-enable import/no-nodejs-modules */
import type { LogoPorts } from '@nett/server/merchant-logos/resolve.ts';

// IPv4 only. Reject special-use ranges, including private, link-local, shared, and multicast.
// https://www.iana.org/assignments/iana-ipv4-special-registry
const blocked = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(network, bits);
}

type Download = Awaited<ReturnType<LogoPorts['read']>>;

async function collect(response: IncomingMessage, maxBytes: number): Promise<Download> {
  const contentType = response.headers['content-type'];
  const encoding = response.headers['content-encoding'];
  if (
    response.statusCode !== 200 ||
    contentType === undefined ||
    (encoding !== undefined && encoding !== 'identity') ||
    Number(response.headers['content-length']) > maxBytes
  ) {
    response.destroy();
    return null;
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk)) return null;
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return { bytes: Buffer.concat(chunks, size), contentType };
}

export const readMerchantLogoSource: LogoPorts['read'] = async (url, maxBytes) => {
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return null;
  const resolver = new Resolver({ timeout: 1200, tries: 1 });
  try {
    const addresses = await resolver.resolve4(url.hostname);
    const [address] = addresses;
    if (address === undefined || addresses.some((ip) => !isIPv4(ip) || blocked.check(ip))) return null;
    // Connect to the checked address while verifying TLS against the reviewed host. No redirect,
    // proxy connection, second DNS lookup, cookies or authorization headers are used.
    // oxlint-disable-next-line promise/avoid-new -- https.get is callback based
    return await new Promise<Download>((resolve, reject) => {
      const request = get(
        {
          hostname: address,
          servername: url.hostname,
          path: url.pathname + url.search,
          agent: false,
          rejectUnauthorized: true,
          signal: AbortSignal.timeout(3000),
          headers: { host: url.hostname, 'accept-encoding': 'identity' },
        },
        (response) => {
          resolve(collect(response, maxBytes));
        },
      );
      request.on('error', reject);
    });
  } catch {
    return null;
  }
};
