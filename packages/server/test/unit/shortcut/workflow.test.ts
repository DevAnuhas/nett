/** The "nett" Shortcut's workflow (scripts/shortcut/workflow.ts): the flow docs/shortcut.md describes. */
import { describe, expect, it } from 'vitest';
import { SHORTCUT_ALERT_PATTERN, SHORTCUT_OTP_PATTERN } from '@nett/core/parsers/shortcut.ts';
import { canonicalJson } from '../../../../../scripts/shortcut/files.ts';
import { IMPORT_QUESTION, buildNettShortcut } from '../../../../../scripts/shortcut/workflow.ts';

const INPUTS = { ingestUrl: 'https://project.example.test/functions/v1/ingest', version: 3 };

type Obj = Record<string, unknown>;

interface Step {
  id: string;
  params: Obj;
}

function obj(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('not an object');
  }
  return Object.fromEntries(Object.entries(value));
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('not a list');
  return value.map((item: unknown) => item);
}

/** Follows a key path through nested dictionaries and lists; undefined once a step is missing. */
function at(value: unknown, ...keys: (string | number)[]): unknown {
  let current = value;
  for (const key of keys) {
    if (current === undefined) break;
    current = typeof key === 'number' ? list(current)[key] : obj(current)[key];
  }
  return current;
}

function workflow(inputs = INPUTS): { wf: Obj; actions: Step[] } {
  const wf = obj(buildNettShortcut(inputs));
  const actions = list(wf.WFWorkflowActions).map((a) => ({
    id: String(at(a, 'WFWorkflowActionIdentifier')).replace('is.workflow.actions.', ''),
    params: obj(at(a, 'WFWorkflowActionParameters')),
  }));
  return { wf, actions };
}

function only<T>(items: readonly T[], what: string): T {
  const [first] = items;
  if (items.length !== 1 || first === undefined) {
    throw new Error(`expected one ${what}, found ${items.length}`);
  }
  return first;
}

/** [variable, Shortcut Input property it reads (if any)] for every Set Variable. */
function variablesSet(actions: readonly Step[]): unknown[][] {
  return actions
    .filter((a) => a.id === 'setvariable')
    .map((a) => [
      a.params.WFVariableName,
      at(a.params, 'WFInput', 'Value', 'Aggrandizements', 0, 'PropertyName'),
    ]);
}

/** The control-flow modes of each If block, in order. */
function controlFlow(actions: readonly Step[]): unknown[][] {
  const modes = new Map<unknown, unknown[]>();
  for (const a of actions.filter((x) => x.id === 'conditional')) {
    const group = a.params.GroupingIdentifier;
    modes.set(group, [...(modes.get(group) ?? []), a.params.WFControlFlowMode]);
  }
  return [...modes.values()];
}

function outputsRead(params: Obj): string[] {
  return [...canonicalJson(params).matchAll(/"OutputUUID":"(?<id>[^"]+)"/gu)].map((m) => m.groups?.id ?? '');
}

/** Action outputs read by an action at or before the one that makes them. */
function outputsReadBeforeMade(actions: readonly Step[]): string[] {
  const made = new Map(actions.map((a, i) => [a.params.UUID, i]));
  return actions.flatMap((a, i) =>
    outputsRead(a.params).filter((id) => (made.get(id) ?? Number.POSITIVE_INFINITY) >= i),
  );
}

function buildOutcome(inputs: { ingestUrl: string; version: number }): string {
  try {
    buildNettShortcut(inputs);
    return 'built';
  } catch (error) {
    return error instanceof RangeError ? 'refused' : 'other';
  }
}

describe('the nett Shortcut workflow', () => {
  it('runs the flow in order: text, sender, OTP stop, non-alert stop, date, token, POST, nothing', () => {
    expect(workflow().actions.map((a) => a.id)).toStrictEqual([
      'comment',
      'conditional',
      'setvariable',
      'conditional',
      'detect.text',
      'setvariable',
      'conditional',
      'gettext',
      'setvariable',
      'conditional',
      'setvariable',
      'conditional',
      'conditional',
      'text.match',
      'conditional',
      'exit',
      'conditional',
      'conditional',
      'text.match',
      'conditional',
      'exit',
      'conditional',
      'conditional',
      'format.date',
      'gettext',
      'downloadurl',
      'nothing',
    ]);
  });

  // Match Text is an App Intent action: `pattern` is its parameter (default [0-9a-zA-Z], which matches
  // almost anything); the legacy key is written too.
  it('stops on the OTP pattern, then on anything the alert pattern does not match', () => {
    const { actions } = workflow();
    const matches = actions.filter((a) => a.id === 'text.match');
    const ifs = matches.map((m) => actions[actions.indexOf(m) + 1]);
    expect({
      patterns: matches.map((m) => m.params.pattern),
      legacy: matches.map((m) => m.params.WFMatchTextPattern),
      caseSensitive: matches.map((m) => [m.params.caseSensitive, m.params.WFMatchTextCaseSensitive]),
      on: matches.map((m) => at(m.params, 'text', 'Value', 'attachmentsByRange', '{0, 1}')),
      conditions: ifs.map((i) => [
        i?.params.WFCondition,
        at(i?.params, 'WFInput', 'Variable', 'Value', 'OutputUUID'),
      ]),
      afterMatch: matches.map((m) => actions[actions.indexOf(m) + 2]?.id),
    }).toStrictEqual({
      patterns: [SHORTCUT_OTP_PATTERN, SHORTCUT_ALERT_PATTERN],
      legacy: [SHORTCUT_OTP_PATTERN, SHORTCUT_ALERT_PATTERN],
      caseSensitive: [
        [false, false],
        [false, false],
      ],
      on: [
        { Type: 'Variable', VariableName: 'text' },
        { Type: 'Variable', VariableName: 'text' },
      ],
      conditions: [
        [100, matches[0]?.params.UUID],
        [101, matches[1]?.params.UUID],
      ],
      afterMatch: ['exit', 'exit'],
    });
  });

  it('takes the text from a Message’s Content, else from the input, and the sender only when there is one', () => {
    const { actions } = workflow();
    expect(variablesSet(actions)).toStrictEqual([
      ['text', 'Content'],
      ['text', undefined],
      ['sender', undefined],
      ['sender', 'Sender'],
    ]);
  });

  it('asks for the token once, on import, into the Text action the Authorization header reads', () => {
    const { wf, actions } = workflow();
    const question = obj(only(list(wf.WFWorkflowImportQuestions), 'import question'));
    const tokenAction = actions[Number(question.ActionIndex)];
    const post = only(
      actions.filter((a) => a.id === 'downloadurl'),
      'POST',
    );
    const header = obj(
      only(list(at(post.params, 'WFHTTPHeaders', 'Value', 'WFDictionaryFieldValueItems')), 'header'),
    );
    expect({
      question: [question.Category, question.ParameterKey, question.Text, question.DefaultValue],
      action: tokenAction?.id,
      header: at(header, 'WFKey', 'Value', 'string'),
      value: at(header, 'WFValue', 'Value', 'string'),
      reads: at(header, 'WFValue', 'Value', 'attachmentsByRange', '{7, 1}', 'OutputUUID'),
    }).toStrictEqual({
      question: ['Parameter', 'WFTextActionText', IMPORT_QUESTION, ''],
      action: 'gettext',
      header: 'Authorization',
      value: 'Bearer ￼',
      reads: tokenAction?.params.UUID,
    });
  });

  it('posts JSON { text, sender, received_at } to the ingest URL it was built with', () => {
    const post = only(
      workflow().actions.filter((a) => a.id === 'downloadurl'),
      'POST',
    );
    const fields = list(at(post.params, 'WFJSONValues', 'Value', 'WFDictionaryFieldValueItems')).map((f) => [
      at(f, 'WFKey', 'Value', 'string'),
      at(f, 'WFValue', 'Value', 'attachmentsByRange', '{0, 1}'),
    ]);
    expect({
      url: at(post.params, 'WFURL', 'Value', 'string'),
      method: post.params.WFHTTPMethod,
      body: post.params.WFHTTPBodyType,
      fields: fields.map(([k]) => k),
    }).toStrictEqual({
      url: INPUTS.ingestUrl,
      method: 'POST',
      body: 'JSON',
      fields: ['text', 'sender', 'received_at'],
    });
    expect(fields[2]?.[1]).toMatchObject({ Type: 'ActionOutput', OutputName: 'Formatted Date' });
  });

  it('closes every If it opens, in order, and only reads outputs of earlier actions', () => {
    const { actions } = workflow();
    expect(controlFlow(actions)).toStrictEqual(Array.from({ length: 4 }, () => [0, 1, 2]));
    expect(actions.flatMap((a) => outputsRead(a.params)).length).toBeGreaterThan(5);
    expect(outputsReadBeforeMade(actions)).toStrictEqual([]);
  });

  it('accepts text and Messages, and is the same every time it is built', () => {
    const { wf } = workflow();
    expect(list(wf.WFWorkflowInputContentItemClasses)).toStrictEqual(
      expect.arrayContaining(['WFStringContentItem', 'WFMessageContentItem']),
    );
    expect(canonicalJson(buildNettShortcut(INPUTS))).toBe(canonicalJson(buildNettShortcut(INPUTS)));
  });

  it('refuses a URL that is not http(s) and a version that is not a positive whole number', () => {
    const bad = [
      { ...INPUTS, ingestUrl: 'not a url' },
      { ...INPUTS, ingestUrl: 'ftp://project.example.test/ingest' },
      { ...INPUTS, version: 0 },
      { ...INPUTS, version: 1.5 },
      { ...INPUTS, version: Number.NaN },
    ];
    expect(bad.map((inputs) => buildOutcome(inputs))).toStrictEqual(bad.map(() => 'refused'));
  });
});
