// oxlint-disable-next-line import/no-nodejs-modules -- the type of the real compiler process
import type { EventEmitter } from 'node:events';
// oxlint-disable-next-line import/no-nodejs-modules -- wait for the real compiler process to exit
import { once } from 'node:events';
import type { Node } from 'typescript/unstable/ast';
import {
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
} from 'typescript/unstable/ast/is';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { API } from 'typescript/unstable/sync';
import { describe, expect, it } from 'vitest';
import {
  bindingCounts,
  calleeName,
  childrenOf,
  closeAfterFailure,
  importedNames,
  isDeclarationName,
  isFunction,
  lastCall,
  readFiles,
  referenceName,
  statementsOf,
  stepsOf,
  stringValue,
  textOf,
  unwrap,
  walk,
} from './syntax';
import type { Parsed, ReadFile } from './syntax';

/** Where a fixture is read from: a `.ts` file, so `<T>x` is a cast and not JSX. */
const PATH = '/fixture.ts';

function treeOf(read: ReadFile): Parsed {
  if (read.error !== undefined) throw new Error(`the fixture does not parse: ${read.error.message}`);
  return read.file;
}

/** Reads `source` as one file and gives `check` its tree, while the parser is open. */
function withFile<T>(source: string, check: (file: Parsed) => T): T {
  return readFiles({ [PATH]: source }, (read) => check(treeOf(read(PATH))));
}

/** Every node under `file` that `is` picks, in source order. */
function nodes<T extends Node>(file: Parsed, is: (node: Node) => node is T): T[] {
  const found: T[] = [];
  walk(file.tree, (node) => {
    if (is(node)) found.push(node);
  });
  return found;
}

/** The one node `is` picks under `file`. */
function one<T extends Node>(file: Parsed, is: (node: Node) => node is T): T {
  const [first, ...rest] = nodes(file, is);
  if (first === undefined || rest.length > 0) {
    throw new Error('the fixture should have exactly one such node');
  }
  return first;
}

/** The first of `found`, which the fixture must have. */
function firstOf<T>(found: readonly T[]): T {
  const [first] = found;
  if (first === undefined) throw new Error('the fixture should have one');
  return first;
}

/** The text of `node`, if there is one. */
function textOfFound(file: Parsed, node: Node | undefined): string | undefined {
  return node === undefined ? undefined : textOf(file, node);
}

/** The expression of each of the file's top-level expression statements. */
function expressions(file: Parsed): Node[] {
  return file.tree.statements.flatMap((statement) =>
    isExpressionStatement(statement) ? [statement.expression] : [],
  );
}

/** The arguments of the file's first call (the outermost, in source order). */
function argumentsOf(file: Parsed): readonly Node[] {
  return firstOf(nodes(file, isCallExpression)).arguments;
}

/** A statement as the test reads it: its text, and whether it is direct and awaited. */
function shown(file: Parsed, body: Node): { text: string; direct: boolean; awaited: boolean }[] {
  return statementsOf(body).map((statement) => ({
    text: textOf(file, statement.node),
    direct: statement.direct,
    awaited: statement.awaited,
  }));
}

describe('readFiles', () => {
  it('reads each file by its path, and says where and why one does not parse', () => {
    const read = readFiles({ '/a.ts': 'f(1);', '/b.ts': 'f(' }, (reader) => [
      reader('/a.ts').file?.text,
      reader('/b.ts').error,
      reader('/missing.ts').error,
    ]);
    expect(read).toStrictEqual([
      'f(1);',
      { pos: 2, message: "')' expected." },
      { pos: 0, message: 'TypeScript did not read it' },
    ]);
  });

  it('keeps the error that `use` throws', () => {
    expect(() =>
      readFiles({ [PATH]: 'f();' }, () => {
        throw new Error('the reader failed');
      }),
    ).toThrow('the reader failed');
  });
});

describe('textOf and stringValue', () => {
  it('gives a node’s text without the comments before it', () => {
    withFile('/* a comment */ f( 1 );', (file) => {
      expect(textOf(file, one(file, isCallExpression))).toBe('f( 1 )');
    });
  });

  it('gives the value of a string or a template without substitutions, and nothing for anything else', () => {
    withFile(`f('a', \`b\`, \`c\${d}\`, 1, e);`, (file) => {
      const args = argumentsOf(file);
      // `.at(5)` is past the last argument: no node at all.
      expect([...args.map((node) => stringValue(node)), stringValue(args.at(5))]).toStrictEqual([
        'a',
        'b',
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });
  });
});

describe('unwrap', () => {
  it('takes off parentheses, as, satisfies, ! and <T> casts, however deep, and leaves anything else', () => {
    withFile("f((('x' as const))!, 'y' satisfies string, <string>'z', ('w'), q, g());", (file) => {
      expect(argumentsOf(file).map((node) => textOf(file, unwrap(node)))).toStrictEqual([
        "'x'",
        "'y'",
        "'z'",
        "'w'",
        'q',
        'g()',
      ]);
    });
  });
});

describe('childrenOf and walk', () => {
  it('gives the nodes directly under a node, in source order', () => {
    withFile('f(a, b);', (file) => {
      expect(childrenOf(one(file, isCallExpression)).map((node) => textOf(file, node))).toStrictEqual([
        'f',
        'a',
        'b',
      ]);
    });
  });

  it('visits a node and everything under it, in source order', () => {
    withFile('f(a, g(b));', (file) => {
      expect(nodes(file, isIdentifier).map((node) => node.text)).toStrictEqual(['f', 'a', 'g', 'b']);
    });
  });
});

describe('calleeName and referenceName', () => {
  it('names a call by its last name, read through member and element access', () => {
    withFile("f(); a.b.f(); a['f'](); a[k](); (f)();", (file) => {
      expect(nodes(file, isCallExpression).map((call) => calleeName(call.expression))).toStrictEqual([
        'f',
        'f',
        'f',
        undefined,
        undefined,
      ]);
    });
  });

  it('names a reference as it is written: a name, or a member of a name', () => {
    withFile("f; ns.f; ns['f']; ns[k]; a.b.f; f();", (file) => {
      expect(expressions(file).map((node) => referenceName(node))).toStrictEqual([
        'f',
        'ns.f',
        'ns.f',
        undefined,
        undefined,
        undefined,
      ]);
    });
  });
});

describe('importedNames', () => {
  it('maps each name imported from the modules it is asked about, and a namespace’s members', () => {
    const source = [
      "import { a, b as bee } from 'vitest';",
      "import * as vt from 'vitest';",
      "import { c } from 'other';",
      "import d from 'vitest';",
      "import 'vitest';",
    ].join('\n');
    withFile(source, (file) => {
      const names = importedNames(file, (specifier) => specifier === 'vitest', ['a', 'b', 'x']);
      expect(Object.fromEntries(names)).toStrictEqual({
        a: 'a',
        bee: 'b',
        'vt.a': 'a',
        'vt.b': 'b',
        'vt.x': 'x',
      });
    });
  });
});

describe('lastCall', () => {
  it('finds the last call made by a name, in a condition or a callback too, and not a method that shares it', () => {
    withFile(
      'cleanup(1); a(); if (x) { cleanup(2); } [1].forEach(() => cleanup(3)); b.cleanup(4);',
      (file) => {
        expect([
          textOfFound(file, lastCall(file.tree, new Set(['cleanup']))),
          lastCall(file.tree, new Set(['missing'])),
        ]).toStrictEqual(['cleanup(3)', undefined]);
      },
    );
  });

  it('finds the last call made by any of several names, or through a namespace', () => {
    withFile('cleanup(1); unmountAll(2); cleanup(3); ns.settle(4); ns.settle(5);', (file) => {
      expect([
        textOfFound(file, lastCall(file.tree, new Set(['cleanup', 'unmountAll']))),
        textOfFound(file, lastCall(file.tree, new Set(['unmountAll']))),
        textOfFound(file, lastCall(file.tree, new Set(['ns.settle']))),
      ]).toStrictEqual(['cleanup(3)', 'unmountAll(2)', 'ns.settle(5)']);
    });
  });
});

describe('isFunction', () => {
  it('is true for a function declaration, a function expression and an arrow, and not for a method or a class', () => {
    withFile('function a() {}\nconst b = function () {};\nconst c = () => 1;\nclass D { m() {} }', (file) => {
      expect(
        [
          one(file, isFunctionDeclaration),
          one(file, isFunctionExpression),
          one(file, isArrowFunction),
          one(file, isMethodDeclaration),
          one(file, isClassDeclaration),
        ].map((node) => isFunction(node)),
      ).toStrictEqual([true, true, true, false, false]);
    });
  });
});

describe('bindingCounts', () => {
  it('counts every name a file binds, in any scope, and not a type’s parameters or a function expression’s own name', () => {
    const source = [
      "import def, { named, other as renamed } from './m';",
      "import * as space from './m';",
      'function over(a: string): void;',
      'function over(a: number): void;',
      'function over(a: unknown): void {}',
      'class Klass {',
      '  constructor(made: number) {}',
      '  method(input: string): void {}',
      '  set value(next: string) {}',
      "  get value(): string { return ''; }",
      '}',
      'const single = 1;',
      'let { left, right: alias } = pair;',
      'const [first, , ...rest] = list;',
      'type Shape = (typed: string) => void;',
      'interface Face { call(sig: string): void }',
      'const fn = function inner(param: number) {};',
      'const arrow = (arg: number) => arg;',
      'try {} catch (caught) {}',
    ].join('\n');
    withFile(source, (file) => {
      expect(Object.fromEntries(bindingCounts(file))).toStrictEqual({
        def: 1,
        named: 1,
        renamed: 1,
        space: 1,
        over: 1,
        a: 1,
        Klass: 1,
        made: 1,
        input: 1,
        next: 1,
        single: 1,
        left: 1,
        alias: 1,
        first: 1,
        rest: 1,
        fn: 1,
        param: 1,
        arrow: 1,
        arg: 1,
        caught: 1,
      });
    });
  });

  it('counts each assignment to a name too: plain, compound, destructuring, and a for-of or for-in target', () => {
    const source = [
      'let changed = 1;',
      'changed = 2;',
      'twice ??= 3;',
      '(paren) = 4;',
      '[swapA, , ...restB] = list;',
      '({ shortA, long: renamedB, ...others } = source);',
      '[withDefault = 1] = list;',
      'for (looped of list) {}',
      'for (key in source) {}',
      'for (const declared of list) {}',
      'counter += 1;',
      'obj.field = 5;',
      'same === other;',
    ].join('\n');
    withFile(source, (file) => {
      expect(Object.fromEntries(bindingCounts(file))).toStrictEqual({
        changed: 2,
        twice: 1,
        paren: 1,
        swapA: 1,
        restB: 1,
        shortA: 1,
        renamedB: 1,
        others: 1,
        withDefault: 1,
        looped: 1,
        key: 1,
        declared: 1,
        counter: 1,
      });
    });
  });
});

describe('isDeclarationName', () => {
  it('is true where a name is declared or a property is named, and false where a name is used', () => {
    const source = [
      "import { i } from 'm';",
      'const a = b;',
      'function c(d) {}',
      'class E {}',
      'const { f: g } = h;',
      'x.y;',
      '({ z: w });',
    ].join('\n');
    withFile(source, (file) => {
      expect(
        Object.fromEntries(nodes(file, isIdentifier).map((node) => [node.text, isDeclarationName(node)])),
      ).toStrictEqual({
        i: true,
        a: true,
        b: false,
        c: true,
        d: true,
        E: true,
        f: true,
        g: true,
        h: false,
        x: false,
        y: true,
        z: true,
        w: false,
      });
    });
  });
});

describe('statementsOf', () => {
  it('reads a file’s statements: an expression statement is direct, any other statement is not', () => {
    withFile('f();\nconst x = 1;\nif (a) throw e;\ng();', (file) => {
      expect(shown(file, file.tree)).toStrictEqual([
        { text: 'f()', direct: true, awaited: false },
        { text: 'const x = 1;', direct: false, awaited: false },
        { text: 'if (a) throw e;', direct: false, awaited: false },
        { text: 'g()', direct: false, awaited: false },
      ]);
    });
  });

  it('reads a function declaration’s, a function expression’s and an arrow’s, awaited or returned', () => {
    const source = [
      'async function h() { a(); await b(); return c(); }',
      'const fe = function () { d(); };',
      'const ar = () => e();',
      'const block = async () => { await f(); };',
    ].join('\n');
    withFile(source, (file) => {
      expect([
        shown(file, one(file, isFunctionDeclaration)),
        shown(file, one(file, isFunctionExpression)),
        ...nodes(file, isArrowFunction).map((arrow) => shown(file, arrow)),
      ]).toStrictEqual([
        [
          { text: 'a()', direct: true, awaited: false },
          { text: 'await b()', direct: true, awaited: true },
          { text: 'c()', direct: true, awaited: true },
        ],
        [{ text: 'd()', direct: true, awaited: false }],
        [{ text: 'e()', direct: true, awaited: true }],
        [{ text: 'await f()', direct: true, awaited: true }],
      ]);
    });
  });

  it('reads nothing in an overload signature, and nothing direct in a body that is not a function', () => {
    withFile('function o(): void;\nfunction o(): void {}\nwithX(() => {});', (file) => {
      expect([
        statementsOf(firstOf(nodes(file, isFunctionDeclaration))),
        shown(file, firstOf(expressions(file))),
      ]).toStrictEqual([[], [{ text: 'withX(() => {})', direct: false, awaited: false }]]);
    });
  });

  it('reads nothing as direct after a statement that may return or throw, a returned call included', () => {
    const source = [
      'function e(on: boolean, k: number) {',
      '  a();',
      '  if (!on) return;',
      '  b();',
      '  return c();',
      '}',
      'function t(k: number) {',
      '  switch (k) { case 1: { throw new Error("k"); } }',
      '  d();',
      '}',
    ].join('\n');
    withFile(source, (file) => {
      expect(nodes(file, isFunctionDeclaration).map((fn) => shown(file, fn))).toStrictEqual([
        [
          { text: 'a()', direct: true, awaited: false },
          { text: 'if (!on) return;', direct: false, awaited: false },
          { text: 'b()', direct: false, awaited: false },
          { text: 'c()', direct: false, awaited: true },
        ],
        [
          { text: 'switch (k) { case 1: { throw new Error("k"); } }', direct: false, awaited: false },
          { text: 'd()', direct: false, awaited: false },
        ],
      ]);
    });
  });

  it('does not take a return or a throw inside a function or a class of its own for the body’s', () => {
    // One function per kind of scope, each ending in a(): a constructor is no scope of its own here,
    // so only the class itself stops its return.
    const scopes = [
      'const f1 = () => { return 1; };',
      'const f2 = function () { throw x; };',
      'const o1 = { m() { return 1; } };',
      'const o2 = { get g() { return 1; } };',
      'const o3 = { set s(v: number) { return; } };',
      'class K { constructor() { return; } }',
      'const C = class { constructor() { return; } };',
    ];
    const source = scopes.map((scope, index) => `function n${index}() {\n  ${scope}\n  a();\n}`).join('\n');
    withFile(source, (file) => {
      expect(nodes(file, isFunctionDeclaration).map((fn) => shown(file, fn).at(-1)?.direct)).toStrictEqual(
        scopes.map(() => true),
      );
    });
  });
});

describe('stepsOf', () => {
  it('lists the named calls a function makes as its direct statements, each awaited or not', () => {
    const source = [
      'async function s(c: boolean) {',
      '  a();',
      '  await ns.b();',
      '  if (c) d();',
      '  [1].forEach(() => e());',
      '  x.y.z();',
      '  void f();',
      '  await g;',
      '  return h();',
      '}',
    ].join('\n');
    withFile(source, (file) => {
      const steps = stepsOf(one(file, isFunctionDeclaration));
      expect(
        steps.map((step) => ({ name: step.name, awaited: step.awaited, call: textOf(file, step.call) })),
      ).toStrictEqual([
        { name: 'a', awaited: false, call: 'a()' },
        { name: 'ns.b', awaited: true, call: 'ns.b()' },
        { name: 'h', awaited: true, call: 'h()' },
      ]);
    });
  });
});

/** A field of an object, read past its type (TypeScript's API keeps these private). */
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** A child process, as far as the test needs one: it can be killed, and says when it exits. */
type Killable = EventEmitter & { kill: (signal: 'SIGKILL') => boolean };

function isChildProcess(value: unknown): value is Killable {
  return typeof field(value, 'kill') === 'function' && typeof field(value, 'once') === 'function';
}

/** The compiler process behind a TypeScript API (its client's channel's child, all private). */
function compilerProcessOf(api: API): Killable {
  const child = field(field(field(api, 'client'), 'channel'), 'child');
  if (!isChildProcess(child)) {
    throw new Error('TypeScript’s API no longer keeps its process where this test looks');
  }
  return child;
}

/**
 * Runs `check` with a real TypeScript API over a one-file project, and closes it however `check`
 * ends (closing twice is safe: the channel's own close swallows its errors).
 */
async function withCompiler(check: (api: API) => Promise<void>): Promise<void> {
  const api = new API({
    cwd: '/probe',
    fs: createVirtualFileSystem({
      '/probe/tsconfig.json': JSON.stringify({ compilerOptions: { noLib: true }, files: ['a.ts'] }),
      '/probe/a.ts': 'export const a = 1;',
    }),
  });
  try {
    api.updateSnapshot({ openProjects: ['/probe/tsconfig.json'] });
    await check(api);
  } finally {
    closeAfterFailure(api);
  }
}

describe('closeAfterFailure', () => {
  it('keeps the first error: a close that throws is dropped, and the client underneath is still closed', () => {
    const closed: string[] = [];
    const api = {
      client: {
        close: (): void => {
          closed.push('client');
        },
      },
      close: (): void => {
        throw new Error('the compiler process is gone');
      },
    };
    closeAfterFailure(api);
    expect(closed).toStrictEqual(['client']);
  });

  it('closes the real channel to a compiler process that died (TypeScript 7.0.2 itself)', async () => {
    await withCompiler(async (api) => {
      const channel = field(field(api, 'client'), 'channel');
      const child = compilerProcessOf(api);
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
      closeAfterFailure(api);
      expect(field(channel, 'readFd')).toBe(-1);
    });
  });
});
