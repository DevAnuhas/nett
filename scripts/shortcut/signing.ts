/**
 * Looks inside a signed .shortcut (macOS only: openssl, aea, aa, plutil). A signed shortcut is an
 * Apple Encrypted Archive ("AEA1", profile 0: signed, not encrypted). Its auth data is a binary
 * plist holding the signing certificate chain; the payload is an Apple Archive with the workflow
 * plist (Shortcut.wflow), which `aea decrypt -sign-pub <leaf key>` verifies and unwraps.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from './run.ts';

export interface SigningCertificate {
  subject: string;
  issuer: string;
  /** ISO 8601, from the certificate's notAfter. */
  expiresAt: string;
}

export interface SignedShortcut {
  /** Leaf first, then the intermediates and root. */
  chain: SigningCertificate[];
  /** The verified payload's workflow plist, as JSON. */
  workflow: unknown;
}

const MAGIC = 'AEA1';
const HEADER_BYTES = 12;

/** The AEA auth data (a binary plist), from the header: magic, profile and strength, length. */
function authData(bytes: Uint8Array): Uint8Array {
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== MAGIC) {
    throw new Error('not a signed shortcut (no AEA1 magic)');
  }
  const length = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0, true);
  return bytes.subarray(HEADER_BYTES, HEADER_BYTES + length);
}

function field(text: string, name: string): string {
  const line = text.split('\n').find((l) => l.startsWith(`${name}=`));
  if (line === undefined) throw new Error(`openssl printed no ${name}`);
  return line.slice(name.length + 1).trim();
}

async function describe(der: string): Promise<SigningCertificate> {
  const out = await run('openssl', [
    'x509',
    '-inform',
    'DER',
    '-in',
    der,
    '-noout',
    '-subject',
    '-issuer',
    '-enddate',
  ]);
  return {
    subject: field(out, 'subject'),
    issuer: field(out, 'issuer'),
    expiresAt: new Date(field(out, 'notAfter')).toISOString(),
  };
}

/** Reads the chain, verifies the signature with the leaf's key and returns the payload plist. */
export async function openSignedShortcut(file: string): Promise<SignedShortcut> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nett-signed-'));
  try {
    const auth = path.join(dir, 'auth.bplist');
    await writeFile(auth, authData(new Uint8Array(await readFile(file))));
    const counted = await run('plutil', ['-extract', 'SigningCertificateChain', 'raw', '-o', '-', auth]);
    const count = Number(counted.trim());
    const ders = Array.from({ length: count }, (_, i) => path.join(dir, `cert${i}.der`));
    const chain: SigningCertificate[] = [];
    for (const [i, der] of ders.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- a chain of three, read in order
      const base64 = await run('plutil', [
        '-extract',
        `SigningCertificateChain.${i}`,
        'raw',
        '-o',
        '-',
        auth,
      ]);
      // oxlint-disable-next-line no-await-in-loop -- see above
      await writeFile(der, Buffer.from(base64.trim(), 'base64'));
      // oxlint-disable-next-line no-await-in-loop -- see above
      chain.push(await describe(der));
    }
    const [leaf] = ders;
    if (leaf === undefined) throw new Error('no signing certificate');
    const key = path.join(dir, 'leaf.pub.pem');
    await writeFile(key, await run('openssl', ['x509', '-inform', 'DER', '-in', leaf, '-pubkey', '-noout']));
    const archive = path.join(dir, 'payload.aar');
    await run('aea', ['decrypt', '-i', file, '-o', archive, '-sign-pub', key]);
    await run('aa', ['extract', '-i', archive, '-d', path.join(dir, 'payload')]);
    const json = await run('plutil', [
      '-convert',
      'json',
      '-o',
      '-',
      path.join(dir, 'payload', 'Shortcut.wflow'),
    ]);
    return { chain, workflow: JSON.parse(json) as unknown };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Paths where two plists (as JSON) differ, ignoring the keys in `allowed`. */
export function plistDifferences(a: unknown, b: unknown, allowed: ReadonlySet<string>, at = ''): string[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    const lengths = a.length === b.length ? [] : [`${at}: ${a.length} vs ${b.length} items`];
    return [...lengths, ...a.flatMap((x: unknown, i) => plistDifferences(x, b[i], allowed, `${at}[${i}]`))];
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted();
    return keys
      .filter((k) => !allowed.has(k))
      .flatMap((k) => plistDifferences(Reflect.get(a, k), Reflect.get(b, k), allowed, `${at}/${k}`));
  }
  return Object.is(a, b) ? [] : [`${at}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
}
