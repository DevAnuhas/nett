/**
 * The Edge Functions, as `supabase/config.jsonc` lists them under `functions`: the one list the
 * bundle script, `deno check`, the deploy and the synthetic journeys read (`scripts/functions.ts`
 * prints it), so a function added there can't miss a step. `functionProblems` is the CI guard
 * (`scripts/ci/edge-functions.ts`): every listed function has its source and its bundle as entry
 * point, every function's source is listed, and no script names the functions by hand or builds a
 * list of its own by scanning the function folders. Pure.
 *
 * It reads code, not comments (a line's comment is left out), and it is a tripwire for the shapes
 * a list takes, line by line: a glob over the folders, `find` or `ls` of them, a directory read
 * whose argument names them. A path built in pieces (`join(root, 'supabase', 'functions')`) or
 * across lines isn't seen.
 */

export interface EdgeFunction {
  name: string;
  entrypoint: string;
}

/** The one function that may carry PDF.js (docs/learned-formats.md §7.1). */
export const PDF_FUNCTION = 'statement-files';

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** The functions config.jsonc lists, in its order. Throws when the block is missing or malformed. */
export function edgeFunctions(config: unknown): EdgeFunction[] {
  const block = field(config, 'functions');
  if (typeof block !== 'object' || block === null || Array.isArray(block)) {
    throw new TypeError('config.jsonc: functions must be an object');
  }
  return Object.entries(block).map(([name, settings]: [string, unknown]) => {
    const entrypoint = field(settings, 'entrypoint');
    if (typeof entrypoint !== 'string') {
      throw new TypeError(`config.jsonc: functions.${name}.entrypoint must be text`);
    }
    return { name, entrypoint };
  });
}

/** The entry point every function is served and deployed from (scripts/bundle-functions.sh writes it). */
export function bundleOf(name: string): string {
  return `./functions/${name}/bundle.js`;
}

export interface FunctionWiring {
  functions: readonly EdgeFunction[];
  /** The directories under supabase/functions that hold an `index.ts` (shared code starts with `_`). */
  sources: readonly string[];
  /** The scripts that act on every function, by path, with their text. */
  consumers: readonly { path: string; text: string }[];
  /** Every other script, by path, with its text: none may build a list of its own. */
  scripts: readonly { path: string; text: string }[];
}

/** The shapes of a second list of the functions, built by scanning their folders. */
const FOLDER_SCANS = [
  // A glob over them.
  /supabase\/functions\/\*/u,
  // `find` or `ls` of them, in one command.
  /\b(?:find|ls)\b[^\n|;&]*supabase\/functions\b/u,
  // A directory read whose argument names them (Node's and Deno's).
  /\b(?:readdir|readdirSync|opendir|opendirSync|readDir|readDirSync)\s*\([^)\n]*supabase\/functions/u,
];

/** The one script that reads the folders: the guard, to find a function the list lacks. */
export const FOLDER_READER = 'scripts/ci/edge-functions.ts';

/** Whether the quotes before a point are all closed: what follows is outside any string. */
function outsideQuotes(text: string): boolean {
  return ["'", '"', '`'].every((quote) => text.split(quote).length % 2 === 1);
}

/**
 * A line's code: without a comment that starts the line (`#` in a shell script; `//`, `/*` or `*`
 * in TypeScript), or one after a space outside any string. Approximate, and never more than the
 * comment goes.
 */
function codeOfLine(line: string, shell: boolean): string {
  const start = line.trimStart();
  if ((shell ? ['#'] : ['//', '/*', '*']).some((mark) => start.startsWith(mark))) return '';
  for (const found of line.matchAll(shell ? /\s#/gu : /\s\/\//gu)) {
    const before = line.slice(0, found.index);
    if (outsideQuotes(before)) return before;
  }
  return line;
}

/** A script's code, line by line, comments left out. */
function codeOf(path: string, text: string): string[] {
  const shell = !path.endsWith('.ts');
  return text.split('\n').map((line) => codeOfLine(line, shell));
}

/** The script every consumer must read the list from. */
export const LIST_SCRIPT = 'scripts/functions.ts';

/** A route to one function (`functions/v1/<name>`): addressing a function, not listing them. */
const ROUTE = /functions\/v1\/[\w-]+/gu;
/** What a function's name can't contain. */
const NOT_NAME = /[^\w-]+/u;

/** The functions a line names outside routes to them. */
function namedIn(line: string, names: ReadonlySet<string>): Set<string> {
  return new Set(
    line
      .replaceAll(ROUTE, ' ')
      .split(NOT_NAME)
      .filter((word) => names.has(word)),
  );
}

/** What is wrong with the functions' wiring; empty when every listed function gets every step. */
export function functionProblems(wiring: FunctionWiring): string[] {
  const names = new Set(wiring.functions.map((f) => f.name));
  const problems: string[] = [];
  for (const f of wiring.functions) {
    if (f.entrypoint !== bundleOf(f.name)) {
      problems.push(`${f.name}: its entrypoint is ${f.entrypoint}, not ${bundleOf(f.name)}`);
    }
    if (!wiring.sources.includes(f.name)) {
      problems.push(`${f.name}: supabase/functions/${f.name}/index.ts is missing`);
    }
  }
  for (const source of wiring.sources) {
    if (!source.startsWith('_') && !names.has(source)) {
      problems.push(`supabase/functions/${source}: not listed under functions in config.jsonc`);
    }
  }
  for (const { path, text } of wiring.consumers) {
    const code = codeOf(path, text);
    if (!code.some((line) => line.includes(LIST_SCRIPT))) {
      problems.push(`${path}: doesn't read the functions from ${LIST_SCRIPT}`);
    }
    for (const line of code) {
      if (namedIn(line, names).size >= 2) problems.push(`${path}: names functions by hand: ${line.trim()}`);
    }
  }
  for (const { path, text } of wiring.scripts) {
    if (path === FOLDER_READER) continue;
    if (codeOf(path, text).some((line) => FOLDER_SCANS.some((scan) => scan.test(line)))) {
      problems.push(`${path}: lists the functions by scanning their folders; read ${LIST_SCRIPT}`);
    }
  }
  return problems;
}
