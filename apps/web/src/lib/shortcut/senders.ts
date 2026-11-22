/**
 * The Shortcut's sender filter. iOS cannot filter a Message automation by sender, so the
 * Shortcut runs on every message and stops unless the sender is one of the plug-ins' bank ids.
 * One anchored regex (pasted into Match Text) instead of an If per bank: adding a bank later
 * means pasting a new pattern, not rebuilding the automation.
 */

const REGEX_SYNTAX = /[$()*+.?[\\\]^{|}]/gu;

function escape(text: string): string {
  return text.replaceAll(REGEX_SYNTAX, String.raw`\$&`);
}

/** '(?i)^(COMBANK|SAMPATHTXN)$': ICU syntax, as the Shortcuts app's Match Text expects. */
export function senderPattern(senders: readonly string[]): string {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const raw of senders) {
    const id = raw.trim();
    if (id !== '' && !seen.has(id.toUpperCase())) {
      seen.add(id.toUpperCase());
      ids.push(escape(id));
    }
  }
  if (ids.length === 0) throw new RangeError('no sender ids to match');
  return `(?i)^(${ids.join('|')})$`;
}

/** The same pattern as a JavaScript RegExp, for tests and previews. */
export function senderRegExp(senders: readonly string[]): RegExp {
  return new RegExp(senderPattern(senders).replace(/^\(\?i\)/u, ''), 'iu');
}
