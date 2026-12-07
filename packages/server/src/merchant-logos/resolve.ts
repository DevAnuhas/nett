/** The resolver receives reviewed public sources only. No transaction or owner enters these ports. */
export interface MerchantLogoSource {
  merchantKey: string;
  website: string;
  websiteAssetHosts: readonly string[];
  appStore?: {
    id: number;
    seller: string;
    assetHosts: readonly string[];
    /** A recorded permission to copy the app icon for this purpose. */
    permission: string | null;
  };
}

export interface LogoImage {
  png: Uint8Array;
  width: number;
  height: number;
}

export interface LogoPorts {
  /** Adapter connects only to a public address. Refuse redirects and bound each response. */
  read: (url: URL, maxBytes: number) => Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** Decode only supported raster formats, strip metadata, and return a newly encoded PNG. */
  sanitize: (bytes: Uint8Array, contentType: string) => Promise<LogoImage | null>;
}

export type LogoOrigin = 'app_store' | 'site_icon' | 'favicon';
export type AppStoreLogoFailure =
  | 'permission_missing'
  | 'lookup_unavailable'
  | 'ambiguous_match'
  | 'unverified_identity'
  | 'artwork_unavailable';

export type LogoResolution = (
  | { status: 'unresolved' }
  | { status: 'review'; origin: LogoOrigin; sourceUrl: string; image: LogoImage }
) & { appStoreFailure?: AppStoreLogoFailure };

const PAGE_LIMIT = 256 * 1024;
const IMAGE_LIMIT = 768 * 1024;
const COPY_LIMIT = 256 * 1024;
const APPLE_LOOKUP = 'https://itunes.apple.com/lookup';
const SAFE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/u;

function sourceUrl(value: string, hosts: readonly string[], base?: URL): URL | null {
  const url = URL.parse(value, base);
  if (
    url === null ||
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.port !== '' ||
    !SAFE_HOST.test(url.hostname) ||
    !hosts.includes(url.hostname)
  ) {
    return null;
  }
  url.hash = '';
  url.search = '';
  return url;
}

function bodyText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function sameSeller(expected: string, value: unknown): boolean {
  if (typeof value !== 'string' || expected.trim().length === 0) return false;
  return value.normalize('NFKC').trim().toLowerCase() === expected.normalize('NFKC').trim().toLowerCase();
}

function appArtwork(
  body: string,
  app: NonNullable<MerchantLogoSource['appStore']>,
  website: URL,
): URL | AppStoreLogoFailure {
  try {
    const payload: unknown = JSON.parse(body);
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('results' in payload) ||
      !Array.isArray(payload.results)
    ) {
      return 'lookup_unavailable';
    }
    if (payload.results.length > 1) return 'ambiguous_match';
    const result: unknown = payload.results[0];
    if (
      typeof result !== 'object' ||
      result === null ||
      !('trackId' in result) ||
      result.trackId !== app.id ||
      !('sellerName' in result) ||
      !sameSeller(app.seller, result.sellerName) ||
      !('sellerUrl' in result) ||
      typeof result.sellerUrl !== 'string' ||
      sourceUrl(result.sellerUrl, [website.hostname]) === null
    ) {
      return 'unverified_identity';
    }
    return 'artworkUrl512' in result && typeof result.artworkUrl512 === 'string'
      ? (sourceUrl(result.artworkUrl512, app.assetHosts) ?? 'artwork_unavailable')
      : 'artwork_unavailable';
  } catch {
    return 'lookup_unavailable';
  }
}

function siteIcon(html: string, website: URL, hosts: readonly string[]): URL | null {
  const head = html.split(/<\/head\s*>/iu, 1)[0] ?? '';
  const clean = head.replaceAll(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, '');
  for (const tag of clean.matchAll(/<link\b(?:"[^"]*"|'[^']*'|[^"'<>])*>/giu)) {
    const attributes = new Map<string, string>();
    for (const attribute of tag[0].matchAll(
      /\s(?<name>[a-z-]+)\s*=\s*(?:"(?<quoted>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s>]+))/giu,
    )) {
      const { name, quoted, single, bare } = attribute.groups ?? {};
      if (name !== undefined) attributes.set(name.toLowerCase(), quoted ?? single ?? bare ?? '');
    }
    const rel = attributes.get('rel')?.toLowerCase().split(/\s+/u) ?? [];
    const href = attributes.get('href');
    if ((!rel.includes('icon') && !rel.includes('apple-touch-icon')) || href === undefined) continue;
    const icon = sourceUrl(href.replaceAll('&amp;', '&'), hosts, website);
    if (icon !== null) return icon;
  }
  return null;
}

async function copyLogo(
  ports: LogoPorts,
  url: URL | null,
  origin: LogoOrigin,
): Promise<LogoResolution | null> {
  if (url === null) return null;
  const asset = await ports.read(url, IMAGE_LIMIT);
  if (asset === null || asset.bytes.byteLength > IMAGE_LIMIT) return null;
  const image = await ports.sanitize(asset.bytes, asset.contentType);
  if (
    image === null ||
    image.png.byteLength === 0 ||
    image.png.byteLength > COPY_LIMIT ||
    image.width < 16 ||
    image.height < 16 ||
    image.width > 256 ||
    image.height > 256
  ) {
    return null;
  }
  return { status: 'review', origin, sourceUrl: url.href, image };
}

export async function resolveMerchantLogo(
  source: MerchantLogoSource,
  ports: LogoPorts,
): Promise<LogoResolution> {
  const reviewedSite = URL.parse(source.website);
  if (reviewedSite === null) return { status: 'unresolved' };
  const website = sourceUrl(source.website, [reviewedSite.hostname]);
  if (website === null) return { status: 'unresolved' };
  const app = source.appStore;
  let appStoreFailure: AppStoreLogoFailure | null = null;
  if (
    app !== undefined &&
    app.permission !== null &&
    app.permission.trim().length > 0 &&
    Number.isSafeInteger(app.id) &&
    app.id > 0
  ) {
    const lookup = new URL(APPLE_LOOKUP);
    lookup.searchParams.set('id', String(app.id));
    const response = await ports.read(lookup, PAGE_LIMIT);
    const artwork =
      response === null || response.bytes.byteLength > PAGE_LIMIT
        ? 'lookup_unavailable'
        : appArtwork(bodyText(response.bytes), app, website);
    if (typeof artwork === 'string') appStoreFailure = artwork;
    else {
      const logo = await copyLogo(ports, artwork, 'app_store');
      if (logo !== null) return logo;
      appStoreFailure = 'artwork_unavailable';
    }
  } else if (app !== undefined) {
    appStoreFailure = 'permission_missing';
  }
  const page = await ports.read(website, PAGE_LIMIT);
  const icon =
    page === null || page.bytes.byteLength > PAGE_LIMIT
      ? null
      : siteIcon(bodyText(page.bytes), website, [website.hostname, ...source.websiteAssetHosts]);
  const declared = await copyLogo(ports, icon, 'site_icon');
  const fallback = declared ?? (await copyLogo(ports, new URL('/favicon.ico', website), 'favicon'));
  const result: LogoResolution = fallback ?? { status: 'unresolved' };
  return appStoreFailure === null ? result : { ...result, appStoreFailure };
}
