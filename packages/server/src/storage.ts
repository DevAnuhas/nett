/**
 * BlobStore backed by Supabase Storage (private bucket 'originals'), over plain fetch so it runs
 * in Node and Deno. Server-side only: uses the project's secret key. Paths are chosen by
 * use-cases and always start with the owner id.
 */
import type { BlobStore } from './db.ts';

export interface SupabaseBlobConfig {
  /** https://<ref>.supabase.co (or http://127.0.0.1:54321 locally) */
  url: string;
  /** sb_secret_… key. Never sent to browsers. */
  secretKey: string;
  bucket?: string;
}

function encodePath(path: string): string {
  return path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function createSupabaseBlobStore(config: SupabaseBlobConfig): BlobStore {
  const bucket = config.bucket ?? 'originals';
  const base = `${config.url.replace(/\/+$/u, '')}/storage/v1`;
  const headers = { apikey: config.secretKey, authorization: `Bearer ${config.secretKey}` };

  return {
    async put(path, bytes, contentType) {
      const res = await fetch(`${base}/object/${bucket}/${encodePath(path)}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': contentType, 'x-upsert': 'false' },
        body: new Uint8Array(bytes), // copy into an ArrayBuffer-backed view (BodyInit excludes SharedArrayBuffer)
      });
      // 409 = same path already stored: paths are content-addressed by the caller, so that is fine.
      if (!res.ok && res.status !== 409) {
        throw new Error(`storage put failed: ${res.status} ${await res.text()}`);
      }
    },
    async signedUrl(path, expiresInSeconds) {
      const res = await fetch(`${base}/object/sign/${bucket}/${encodePath(path)}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ expiresIn: expiresInSeconds }),
      });
      if (!res.ok) throw new Error(`storage sign failed: ${res.status} ${await res.text()}`);
      const body: unknown = await res.json();
      const signed: unknown =
        typeof body === 'object' && body !== null ? Reflect.get(body, 'signedURL') : null;
      if (typeof signed !== 'string') throw new TypeError('storage sign returned no URL');
      return `${base}${signed}`;
    },
  };
}
