// oxlint-disable no-bitwise -- RC4 and PDF's key derivation are byte arithmetic
/**
 * A small PDF writer for tests only (docs/learned-formats.md §10): synthetic statements as real
 * PDFs that PDF.js opens, with the shapes real producers write (kerning, fake bold, hidden text,
 * turned pages, pictures, locked files) and planted words in places Nett must never read. Never
 * used outside tests. Deterministic: the same spec gives the same bytes.
 *
 * Locked files use PDF's standard security handler: RC4 128-bit (revision 3) and AES-256
 * (revision 6). Node 24's default OpenSSL has no RC4, so it is written here; MD5, SHA and AES come
 * from node:crypto (test code only).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- test code: MD5, SHA and AES for locked fixtures
import { createCipheriv, createHash } from 'node:crypto';

export interface TextRun {
  text: string;
  /** Left edge, in points from the page's left as displayed. */
  x: number;
  /** Baseline, in points from the page's top as displayed. */
  y: number;
  size?: number;
  /** Drawn invisibly (text rendering mode 3), as a scanner's OCR layer is. */
  hidden?: boolean;
  /** Drawn in white. */
  white?: boolean;
  /** Turned by this many degrees (a diagonal watermark). */
  rotate?: number;
  /** Written as a TJ array split at this index, with a kerning adjustment, as producers do. */
  kernAt?: number;
}

export interface Picture {
  /** Where it is drawn, in displayed points (top-left corner). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The /Width and /Height its dictionary declares: a number, or null to leave it out. Defaults to 2. */
  declaredWidth?: number | null;
  declaredHeight?: number | null;
  /** Drawn inline (BI … ID … EI) in the content stream instead of as an XObject. */
  inline?: boolean;
  /** Its /Subtype name written with a # escape (/Im#61ge). */
  escapedName?: boolean;
}

export interface PageSpec {
  /** Unrotated page size; defaults to A4 portrait. */
  width?: number;
  height?: number;
  rotate?: 0 | 90 | 180 | 270;
  texts?: TextRun[];
  pictures?: Picture[];
  /** Words in a text annotation on this page. */
  annotation?: string;
}

export interface PdfSpec {
  pages: PageSpec[];
  /** The document information dictionary (Title, Author …). */
  info?: Record<string, string>;
  /** A filled-in form field's value. */
  formField?: string;
  /** An attached file. */
  attachment?: { name: string; text: string };
  encrypt?: { method: 'rc4-128' | 'aes-256'; userPassword: string };
}

const A4 = { width: 595, height: 842 };
const BYTE = 255;
const encoder = new TextEncoder();

function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => (ch.codePointAt(0) ?? 0) & BYTE);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function md5(...parts: Uint8Array[]): Uint8Array {
  const hash = createHash('md5');
  for (const p of parts) hash.update(p);
  return new Uint8Array(hash.digest());
}

function sha(bits: 256 | 384 | 512, data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash(`sha${bits}`).update(data).digest());
}

function swap(s: number[], i: number, j: number): void {
  const held = s[i] ?? 0;
  s[i] = s[j] ?? 0;
  s[j] = held;
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + (s[i] ?? 0) + (key[i % key.length] ?? 0)) & BYTE;
    swap(s, i, j);
  }
  const out = new Uint8Array(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k += 1) {
    a = (a + 1) & BYTE;
    b = (b + (s[a] ?? 0)) & BYTE;
    swap(s, a, b);
    out[k] = (data[k] ?? 0) ^ (s[((s[a] ?? 0) + (s[b] ?? 0)) & BYTE] ?? 0);
  }
  return out;
}

function aesCbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array, padding: boolean): Uint8Array {
  const cipher = createCipheriv(key.length === 16 ? 'aes-128-cbc' : 'aes-256-cbc', key, iv);
  cipher.setAutoPadding(padding);
  return concat([new Uint8Array(cipher.update(data)), new Uint8Array(cipher.final())]);
}

/** A fixed, synthetic byte sequence: tests need no randomness. */
function seeded(length: number, seed: number): Uint8Array {
  return Uint8Array.from({ length }, (_, i) => (seed * 31 + i * 17) & BYTE);
}

const PADDING = Uint8Array.from([
  40, 191, 78, 94, 78, 117, 138, 65, 100, 0, 78, 86, 255, 250, 1, 8, 46, 46, 0, 182, 208, 104, 62, 128, 47,
  12, 169, 254, 100, 83, 105, 122,
]);

function padded(password: string): Uint8Array {
  const bytes = latin1(password).slice(0, 32);
  return concat([bytes, PADDING.slice(0, 32 - bytes.length)]);
}

const PERMISSIONS = -4;

function le32(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, n, true);
  return out;
}

interface Security {
  dict: string;
  encrypt: (data: Uint8Array, num: number) => Uint8Array;
}

function rounds(seed: Uint8Array, apply: (value: Uint8Array) => Uint8Array, times: number): Uint8Array {
  let value = seed;
  for (let i = 0; i < times; i += 1) {
    value = apply(value);
  }
  return value;
}

function rc4Chain(key: Uint8Array, data: Uint8Array): Uint8Array {
  let out = rc4(key, data);
  for (let i = 1; i <= 19; i += 1) {
    const round = i;
    out = rc4(
      key.map((b) => b ^ round),
      out,
    );
  }
  return out;
}

function rc4Security(userPassword: string, id: Uint8Array): Security {
  const ownerKey = rounds(md5(padded(`${userPassword}-owner`)), (k) => md5(k), 50);
  const o = rc4Chain(ownerKey, padded(userPassword));
  const key = rounds(md5(padded(userPassword), o, le32(PERMISSIONS), id), (k) => md5(k), 50);
  const u = concat([rc4Chain(key, md5(PADDING, id)), new Uint8Array(16)]);
  return {
    dict: `<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${PERMISSIONS} /O <${hex(o)}> /U <${hex(u)}> >>`,
    encrypt: (data, num) =>
      rc4(md5(key, Uint8Array.of(num & BYTE, (num >> 8) & BYTE, (num >> 16) & BYTE, 0, 0)), data),
  };
}

const SHA_BY_MOD: readonly (256 | 384 | 512)[] = [256, 384, 512];

/** PDF 2.0's hash for revision 6 (ISO 32000-2, algorithm 2.B). */
function hash2b(password: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array {
  let k = sha(256, concat([password, salt, udata]));
  let round = 0;
  for (;;) {
    const unit = concat([password, k, udata]);
    const k1 = concat(Array.from({ length: 64 }, () => unit));
    const e = aesCbc(k.slice(0, 16), k.slice(16, 32), k1, false);
    const mod = e.slice(0, 16).reduce((n, b) => n + b, 0) % 3;
    k = sha(SHA_BY_MOD[mod] ?? 256, e);
    round += 1;
    if (round >= 64 && (e.at(-1) ?? 0) <= round - 32) break;
  }
  return k.slice(0, 32);
}

function aesSecurity(userPassword: string): Security {
  const password = encoder.encode(userPassword);
  const owner = encoder.encode(`${userPassword}-owner`);
  const fileKey = seeded(32, 7);
  const zero = new Uint8Array(16);
  const none = new Uint8Array();
  const [uvs, uks, ovs, oks] = [seeded(8, 1), seeded(8, 2), seeded(8, 3), seeded(8, 4)];
  const u = concat([hash2b(password, uvs, none), uvs, uks]);
  const ue = aesCbc(hash2b(password, uks, none), zero, fileKey, false);
  const o = concat([hash2b(owner, ovs, u), ovs, oks]);
  const oe = aesCbc(hash2b(owner, oks, u), zero, fileKey, false);
  const block = concat([
    le32(PERMISSIONS),
    Uint8Array.of(BYTE, BYTE, BYTE, BYTE),
    latin1('Tadb'),
    seeded(4, 5),
  ]);
  const perms = aesCbc(fileKey, zero, block, false);
  return {
    dict:
      `<< /Filter /Standard /V 5 /R 6 /Length 256 /P ${PERMISSIONS} /StmF /StdCF /StrF /StdCF ` +
      `/CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> ` +
      `/O <${hex(o)}> /U <${hex(u)}> /OE <${hex(oe)}> /UE <${hex(ue)}> /Perms <${hex(perms)}> >>`,
    encrypt: (data, num) => {
      const iv = seeded(16, num);
      return concat([iv, aesCbc(fileKey, iv, data, true)]);
    },
  };
}

function securityFor(spec: PdfSpec, id: Uint8Array): Security | null {
  if (spec.encrypt === undefined) return null;
  if (spec.encrypt.method === 'rc4-128') return rc4Security(spec.encrypt.userPassword, id);
  return aesSecurity(spec.encrypt.userPassword);
}

function literal(text: string): string {
  const escaped = text
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('(', String.raw`\(`)
    .replaceAll(')', String.raw`\)`);
  return `(${escaped})`;
}

/** The text matrix that draws upright text at displayed (x, y) on a page turned by `/Rotate`. */
function placement(page: PageSpec, run: { x: number; y: number; size: number; degrees: number }): string {
  const w = page.width ?? A4.width;
  const h = page.height ?? A4.height;
  const rad = (run.degrees * Math.PI) / 180;
  const cos = Math.cos(rad) * run.size;
  const sin = Math.sin(rad) * run.size;
  const { x, y } = run;
  switch (page.rotate ?? 0) {
    case 0: {
      return `${cos} ${sin} ${-sin} ${cos} ${x} ${h - y} Tm`;
    }
    case 90: {
      // Displayed (X, Y) is the page's (Y, X); text running +X runs up the page.
      return `${-sin} ${cos} ${-cos} ${-sin} ${y} ${x} Tm`;
    }
    case 180: {
      return `${-cos} ${-sin} ${sin} ${-cos} ${w - x} ${y} Tm`;
    }
    case 270: {
      return `${sin} ${-cos} ${cos} ${sin} ${w - y} ${h - x} Tm`;
    }
    default: {
      throw new TypeError(`no such page rotation: ${String(page.rotate)}`);
    }
  }
}

function textOps(page: PageSpec, run: TextRun): string {
  const show =
    run.kernAt === undefined
      ? `${literal(run.text)} Tj`
      : `[${literal(run.text.slice(0, run.kernAt))} -20 ${literal(run.text.slice(run.kernAt))}] TJ`;
  return [
    'BT',
    '/F1 1 Tf',
    run.hidden === true ? '3 Tr' : '0 Tr',
    run.white === true ? '1 g' : '0 g',
    placement(page, { x: run.x, y: run.y, size: run.size ?? 10, degrees: run.rotate ?? 0 }),
    show,
    'ET',
  ].join('\n');
}

function sizes(picture: Picture, keys: { w: string; h: string }): string {
  const w = picture.declaredWidth === undefined ? 2 : picture.declaredWidth;
  const h = picture.declaredHeight === undefined ? 2 : picture.declaredHeight;
  return `${w === null ? '' : `/${keys.w} ${w} `}${h === null ? '' : `/${keys.h} ${h} `}`;
}

function pictureOps(page: PageSpec, picture: Picture, name: string): string {
  const h = page.height ?? A4.height;
  const at = `q ${picture.width} 0 0 ${picture.height} ${picture.x} ${h - picture.y - picture.height} cm`;
  if (picture.inline !== true) return `${at} /${name} Do Q`;
  return `${at} BI ${sizes(picture, { w: 'W', h: 'H' })}/CS /G /BPC 8 ID \u0080\u0080\u0080\u0080 EI Q`;
}

interface PdfObject {
  /** The dictionary or value, written as is. */
  body: string;
  /** A stream's raw content, if any. */
  stream?: Uint8Array;
  /** Strings to write encrypted, in place of `{s0}`, `{s1}` … in the body. */
  strings?: string[];
}

class Objects {
  readonly list: PdfObject[] = [];

  add(object: PdfObject): number {
    this.list.push(object);
    return this.list.length;
  }
}

function addPictures(objects: Objects, page: PageSpec): { xobjects: string[]; draws: string[] } {
  const xobjects: string[] = [];
  const draws: string[] = [];
  for (const [k, picture] of (page.pictures ?? []).entries()) {
    const name = `Im${k + 1}`;
    if (picture.inline !== true) {
      const subtype = picture.escapedName === true ? '/Im#61ge' : '/Image';
      const dims = sizes(picture, { w: 'Width', h: 'Height' });
      const ref = objects.add({
        body: `<< /Type /XObject /Subtype ${subtype} ${dims}/ColorSpace /DeviceGray /BitsPerComponent 8 >>`,
        stream: Uint8Array.of(128, 128, 128, 128),
      });
      xobjects.push(`/${name} ${ref} 0 R`);
    }
    draws.push(pictureOps(page, picture, name));
  }
  return { xobjects, draws };
}

function addPage(
  objects: Objects,
  page: PageSpec,
  field: string | undefined,
): { ref: number; fieldRef: number | null } {
  const { xobjects, draws } = addPictures(objects, page);
  const content = [...draws, ...(page.texts ?? []).map((t) => textOps(page, t))].join('\n');
  const contentRef = objects.add({ body: '<< >>', stream: latin1(content) });
  const annots: number[] = [];
  if (page.annotation !== undefined) {
    const body = '<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /Contents {s0} >>';
    annots.push(objects.add({ body, strings: [page.annotation] }));
  }
  const fieldRef =
    field === undefined
      ? null
      : objects.add({
          body: '<< /Type /Annot /Subtype /Widget /FT /Tx /T {s0} /V {s1} /Rect [40 40 200 60] >>',
          strings: ['field', field],
        });
  if (fieldRef !== null) annots.push(fieldRef);
  const w = page.width ?? A4.width;
  const h = page.height ?? A4.height;
  const annotsEntry = annots.length > 0 ? ` /Annots [${annots.map((r) => `${r} 0 R`).join(' ')}]` : '';
  const ref = objects.add({
    body:
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Rotate ${page.rotate ?? 0} ` +
      `/Resources << /Font << /F1 3 0 R >> /XObject << ${xobjects.join(' ')} >> >> ` +
      `/Contents ${contentRef} 0 R${annotsEntry} >>`,
  });
  return { ref, fieldRef };
}

function serialize(object: PdfObject, num: number, security: Security | null): Uint8Array {
  const seal = (data: Uint8Array) => (security === null ? data : security.encrypt(data, num));
  let { body } = object;
  for (const [k, value] of (object.strings ?? []).entries()) {
    body = body.replaceAll(`{s${k}}`, `<${hex(seal(latin1(value)))}>`);
  }
  const stream = object.stream === undefined ? null : seal(object.stream);
  if (stream !== null) body = body.replace(/>>\s*$/u, `/Length ${stream.length} >>`);
  return concat([
    latin1(`${num} 0 obj\n${body}\n`),
    ...(stream === null ? [] : [latin1('stream\n'), stream, latin1('\nendstream\n')]),
    latin1('endobj\n'),
  ]);
}

interface Layout {
  count: number;
  offsets: number[];
  start: number;
  info: number | null;
  encrypt: number | null;
  id: Uint8Array;
}

function trailer(at: Layout): string {
  const info = at.info === null ? '' : ` /Info ${at.info} 0 R`;
  const encrypt = at.encrypt === null ? '' : ` /Encrypt ${at.encrypt} 0 R`;
  return [
    `xref\n0 ${at.count}\n0000000000 65535 f \n`,
    ...at.offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${at.count} /Root 1 0 R${info}${encrypt} /ID [<${hex(at.id)}> <${hex(at.id)}>] >>\n`,
    `startxref\n${at.start}\n%%EOF\n`,
  ].join('');
}

function addDocumentParts(
  objects: Objects,
  spec: PdfSpec,
  pages: { refs: number[]; fields: number[] },
): number | null {
  let names = '';
  const catalogStrings: string[] = [];
  if (spec.attachment !== undefined) {
    const fileRef = objects.add({ body: '<< /Type /EmbeddedFile >>', stream: latin1(spec.attachment.text) });
    const specRef = objects.add({
      body: `<< /Type /Filespec /F {s0} /EF << /F ${fileRef} 0 R >> >>`,
      strings: [spec.attachment.name],
    });
    names = ` /Names << /EmbeddedFiles << /Names [{s0} ${specRef} 0 R] >> >>`;
    catalogStrings.push(spec.attachment.name);
  }
  const fields = pages.fields.map((r) => `${r} 0 R`).join(' ');
  const acroForm = pages.fields.length > 0 ? ` /AcroForm << /Fields [${fields}] >>` : '';
  objects.list[0] = { body: `<< /Type /Catalog /Pages 2 0 R${names}${acroForm} >>`, strings: catalogStrings };
  const kids = pages.refs.map((r) => `${r} 0 R`).join(' ');
  objects.list[1] = { body: `<< /Type /Pages /Kids [${kids}] /Count ${pages.refs.length} >>` };
  if (spec.info === undefined) return null;
  const entries = Object.entries(spec.info);
  return objects.add({
    body: `<< ${entries.map(([k], i) => `/${k} {s${i}}`).join(' ')} >>`,
    strings: entries.map(([, v]) => v),
  });
}

/** Writes the PDF the spec describes. */
export function writePdf(spec: PdfSpec): Uint8Array {
  const objects = new Objects();
  // 1 catalog, 2 pages, 3 font; the rest follow.
  objects.add({ body: '' });
  objects.add({ body: '' });
  objects.add({ body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' });
  const refs: number[] = [];
  const fields: number[] = [];
  for (const [p, page] of spec.pages.entries()) {
    const added = addPage(objects, page, p === 0 ? spec.formField : undefined);
    refs.push(added.ref);
    if (added.fieldRef !== null) fields.push(added.fieldRef);
  }
  const info = addDocumentParts(objects, spec, { refs, fields });
  const id = md5(latin1(JSON.stringify(spec)));
  const security = securityFor(spec, id);
  const header = latin1('%PDF-1.7\n%âãÏÓ\n');
  const chunks: Uint8Array[] = [header];
  const offsets: number[] = [];
  let { length } = header;
  for (const [i, object] of objects.list.entries()) {
    const chunk = serialize(object, i + 1, security);
    offsets.push(length);
    chunks.push(chunk);
    length += chunk.length;
  }
  const encrypt = security === null ? null : objects.list.length + 1;
  if (security !== null) {
    const chunk = latin1(`${encrypt} 0 obj\n${security.dict}\nendobj\n`);
    offsets.push(length);
    chunks.push(chunk);
    length += chunk.length;
  }
  chunks.push(latin1(trailer({ count: offsets.length + 1, offsets, start: length, info, encrypt, id })));
  return concat(chunks);
}
