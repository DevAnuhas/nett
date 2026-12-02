import type { BlobStore } from '../../src/db.ts';

/** In-memory BlobStore for tests. Keys are storage paths (owner-prefixed by the use-cases). */
export class MemoryBlobStore implements BlobStore {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(path, { bytes, contentType });
  }

  async signedUrl(path: string, expiresInSeconds: number): Promise<string> {
    if (!this.objects.has(path)) throw new Error(`no such object: ${path}`);
    return `memory://${path}?expires=${expiresInSeconds}`;
  }
}
