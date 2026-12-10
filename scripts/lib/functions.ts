/**
 * The Edge Functions, as `supabase/config.jsonc` lists them under `functions`: the one list the
 * bundle script, `deno check`, the deploy and the synthetic journeys read (`scripts/functions.ts`
 * prints it), so a function added there can't miss a step. `functionProblems` is the CI guard
 * (`scripts/ci/edge-functions.ts`): every listed function has its source and its bundle as entry
 * point, every function's source is listed, and no script names the functions by hand or builds a
 * list of its own by scanning the function folders. Pure.
 *
 * It reads code, not comments: TypeScript through js-source.ts, a shell script with its quotes
 * carried across lines (`bun -e '…'` over many) and its heredoc bodies kept whole as the text they
 * are. It is a tripwire for the shapes such a list takes, one line at a time: a glob over the
 * folders; `find` or `ls` of them, also after a `cd` into them; a directory read or glob scan
 * (`readdir`, `Deno.readDir`, `Bun.Glob` …) on a line that names them. Not seen: a path built in
 * pieces (`join(root, 'supabase', 'functions')`) or held in a variable and read on another line,
 * and a `cd` on one line with the `ls` on the next.
 */
import { readJsSource } from './js-source.ts';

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

/** A directory read or a glob scan, in Node, Deno or Bun. */
const DIRECTORY_READ =
  /\b(?:readdir|readdirSync|opendir|opendirSync|readDir|readDirSync|glob|globSync|Glob)\b/u;
/** The functions' folders, named. */
const FUNCTIONS_FOLDER = /supabase\/functions\b/u;

/** The shapes of a second list of the functions, built by scanning their folders, one line each. */
const FOLDER_SCANS: readonly ((line: string) => boolean)[] = [
  // A glob over them.
  (line) => /supabase\/functions\/\*/u.test(line),
  // `find` or `ls` of them, in one command, or after a `cd` into them.
  (line) => /\b(?:find|ls)\b[^\n|;&]*supabase\/functions\b/u.test(line),
  (line) => /\bcd\b[^\n|;&]*supabase\/functions\b.*(?:\b(?:find|ls)\b|\*)/u.test(line),
  // A directory read or a glob scan on a line that names them, wherever on it.
  (line) => DIRECTORY_READ.test(line) && FUNCTIONS_FOLDER.test(line),
];

/** The one script that reads the folders: the guard, to find a function the list lacks. */
export const FOLDER_READER = 'scripts/ci/edge-functions.ts';

/** A heredoc's word after its `<<` (`<<EOF`, `<<-'EOF'`). */
const HEREDOC_WORD = /^-?\s*(?<quote>['"]?)(?<word>\w+)\k<quote>/u;

interface ShellLine {
  /** The line without its comment. */
  code: string;
  /** The quote still open at its end, carried to the next line. */
  quote: string | null;
  /** The word that ends a heredoc this line opens. */
  heredoc: string | null;
}

/** The word of a heredoc that a `<<` at `i` opens (`<<EOF`, `<<-'EOF'`, never a `<<<` string), if any. */
function heredocAt(line: string, i: number): string | null {
  if (!line.startsWith('<<', i) || line[i + 2] === '<' || line[i - 1] === '<') return null;
  return HEREDOC_WORD.exec(line.slice(i + 2))?.groups?.word ?? null;
}

/**
 * One line of a shell script, read from inside `open` (a quote left open on the line before): a
 * `#` that starts a word outside quotes starts its comment; a `<<` outside quotes opens a heredoc.
 */
function shellLine(line: string, open: string | null): ShellLine {
  let quote = open;
  let heredoc: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    const startsWord = i === 0 || /\s/u.test(line[i - 1] ?? '');
    if (quote === null && c === '#' && startsWord) return { code: line.slice(0, i), quote, heredoc };
    if (quote === null) heredoc = heredocAt(line, i) ?? heredoc;
    if (c === '\\' && quote !== "'") {
      i += 1;
    } else if ((c === "'" || c === '"') && (quote === null || quote === c)) {
      quote = quote === null ? c : null;
    }
  }
  return { code: line, quote, heredoc };
}

/** A shell script's code, line by line: comments left out, heredoc bodies kept whole. */
function shellCode(text: string): string[] {
  const lines: string[] = [];
  let quote: string | null = null;
  let heredoc: string | null = null;
  for (const line of text.split('\n')) {
    if (heredoc === null) {
      const read = shellLine(line, quote);
      lines.push(read.code);
      ({ quote, heredoc } = read);
    } else {
      lines.push(line);
      if (line.trim() === heredoc) heredoc = null;
    }
  }
  return lines;
}

/**
 * A script's code, line by line, comments left out, and why it can't be read to its end (null when
 * it can). A TypeScript script left open there is not read on: a comment the lexer opened would blank
 * what follows, a folder scan included.
 */
function codeOf(path: string, text: string): { lines: string[]; unreadable: string | null } {
  if (!path.endsWith('.ts')) return { lines: shellCode(text), unreadable: null };
  const { code, unreadable } = readJsSource(text);
  return { lines: code.split('\n'), unreadable };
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
    const code = codeOf(path, text).lines;
    if (!code.some((line) => line.includes(LIST_SCRIPT))) {
      problems.push(`${path}: doesn't read the functions from ${LIST_SCRIPT}`);
    }
    for (const line of code) {
      if (namedIn(line, names).size >= 2) problems.push(`${path}: names functions by hand: ${line.trim()}`);
    }
  }
  for (const { path, text } of wiring.scripts) {
    if (path === FOLDER_READER) continue;
    const { lines, unreadable } = codeOf(path, text);
    if (unreadable !== null) {
      problems.push(`${path}: unreadable: ${unreadable}`);
      continue;
    }
    if (lines.some((line) => FOLDER_SCANS.some((scans) => scans(line)))) {
      problems.push(`${path}: lists the functions by scanning their folders; read ${LIST_SCRIPT}`);
    }
  }
  return problems;
}
