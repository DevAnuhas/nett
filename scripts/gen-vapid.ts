/**
 * Prints a fresh VAPID key pair for web push (D-014): P-256, public key as the uncompressed point,
 * private key as the raw scalar, both base64url (the format web-push and browsers expect).
 * Put the values in the web app's env (Vercel); never commit them.
 * Usage: bun scripts/gen-vapid.ts [subject]   (subject: mailto:you@example.com or https URL)
 */

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (raw.byteLength !== 65 || typeof jwk.d !== 'string') throw new Error('unexpected key format');
  return { publicKey: base64url(raw), privateKey: jwk.d };
}

if (import.meta.main) {
  const subject = process.argv[2] ?? 'mailto:owner@example.com';
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  const { publicKey, privateKey } = await generateVapidKeys();
  process.stdout.write(
    `NEXT_PUBLIC_VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=${subject}\n`,
  );
}
