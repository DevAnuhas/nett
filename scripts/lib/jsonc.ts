/**
 * JSON with comments and trailing commas, as `supabase/config.jsonc` is written: shared by the
 * scripts that read it (the auth email settings, the Edge Functions' list).
 */

/** JSON with comments and trailing commas (config.jsonc): comments go, strings stay intact. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
      out += text.slice(start, i);
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return JSON.parse(out.replaceAll(/,(?<close>\s*[}\]])/gu, '$<close>'));
}
