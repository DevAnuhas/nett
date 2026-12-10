/**
 * The footer's per-IP limit (D-189): which address a request came from, and the key it counts
 * under. Pure Web APIs (Node + Deno).
 */

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/u;
const HEXTET = /^[0-9a-f]{1,4}$/u;
const IPV4_MAPPED = 65_535;

function partsOf(half: string | undefined): string[] {
  return half === undefined || half === '' ? [] : half.split(':');
}

/** An IPv4 address as the two IPv6 words that hold it. */
function ipv4Words(address: string): string[] {
  const [a = 0, b = 0, c = 0, d = 0] = address.split('.').map(Number);
  return [(a * 256 + b).toString(16), (c * 256 + d).toString(16)];
}

/** The eight words of an IPv6 address (an IPv4 tail counts as two), as numbers, or null. */
function words(address: string): number[] | null {
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = partsOf(halves[0]);
  const tail = partsOf(halves[1]);
  const end = tail.length > 0 ? tail : head;
  const last = end.at(-1);
  if (last !== undefined && IPV4.test(last)) end.splice(-1, 1, ...ipv4Words(last));
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...tail];
  if (!all.every((w) => HEXTET.test(w))) return null;
  return all.map((w) => Number.parseInt(w, 16));
}

/**
 * The per-IP limit's key for an address: an IPv4 address as it is, an IPv6 address by its /64 (one
 * home or phone gets a whole /64, so its addresses are one sender), an IPv4-mapped IPv6 address as
 * its IPv4. Null for anything else.
 */
export function ipBucket(raw: string): string | null {
  const address = raw.trim().toLowerCase();
  if (IPV4.test(address)) return address;
  if (!address.includes(':') || address.length > 45) return null;
  const all = words(address);
  if (all === null) return null;
  if (all.slice(0, 5).every((w) => w === 0) && all[5] === IPV4_MAPPED) {
    const [hi = 0, lo = 0] = all.slice(6);
    return [Math.floor(hi / 256), hi % 256, Math.floor(lo / 256), lo % 256].join('.');
  }
  return `${all
    .slice(0, 4)
    .map((w) => w.toString(16))
    .join(':')}::/64`;
}

/**
 * The sender's address as the platform saw it, keyed for the per-IP limit (null: unknown, one
 * shared bucket). Nothing Supabase publishes says, for Edge Functions, which header carries the
 * sender's address or which one a client cannot forge (read 10 Dec 2026). The one discussion found
 * (github.com/orgs/supabase/discussions/34647, April 2025) is about requests to its REST API
 * (PostgREST), where the platform appends the address it saw to `X-Forwarded-For`; it says nothing
 * of Edge Functions. Cloudflare, in front of Supabase, sets `CF-Connecting-IP` to the address it saw.
 * So: CF-Connecting-IP, else the last X-Forwarded-For entry (a platform's append, never the first,
 * which a client writes). An assumption until the go-live check compares the stored keys from two
 * networks with forged headers (docs/email.md, "Before news goes live"); signups stay closed until
 * it passes.
 */
export function clientIp(req: Request): string | null {
  const cloudflare = req.headers.get('cf-connecting-ip');
  if (cloudflare !== null) return ipBucket(cloudflare);
  const forwarded = (req.headers.get('x-forwarded-for') ?? '').split(',').at(-1);
  return forwarded === undefined ? null : ipBucket(forwarded);
}
