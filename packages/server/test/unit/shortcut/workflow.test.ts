/** The "nett" Shortcut's workflow (scripts/shortcut/workflow.ts): the flow docs/shortcut.md describes. */
import { describe, expect, it } from 'vitest';
import { isOtp } from '@nett/core/parsers/otp.ts';
import { SHORTCUT_PATTERNS, shortcutDecision } from '@nett/core/parsers/shortcut.ts';
import { canonicalJson } from '../../../../../scripts/shortcut/files.ts';
import {
  IMPORT_QUESTION,
  buildNettShortcut,
  shippedUrlProblem,
} from '../../../../../scripts/shortcut/workflow.ts';
import { PHONE_GAPS, SHORTCUT_CORPUS } from './corpus.ts';
import { runWorkflow } from './run-workflow.ts';

const INPUTS = { ingestUrl: 'https://project.example.test/functions/v1/ingest', version: 4 };

/** An uppercase version-4 UUID, as Shortcuts writes a trigger's. */
const TRIGGER_UUID = /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/u;

/** The root keys v3 had: v4 adds only the trigger. */
const V3_ROOT_KEYS = [
  'WFQuickActionSurfaces',
  'WFWorkflowActions',
  'WFWorkflowClientVersion',
  'WFWorkflowHasOutputFallback',
  'WFWorkflowHasShortcutInputVariables',
  'WFWorkflowIcon',
  'WFWorkflowImportQuestions',
  'WFWorkflowInputContentItemClasses',
  'WFWorkflowMinimumClientVersion',
  'WFWorkflowMinimumClientVersionString',
  'WFWorkflowOutputContentItemClasses',
  'WFWorkflowTypes',
] as const;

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

/** The variable a text parameter reads (its first attachment). */
function input(step: Step, key: string): unknown {
  return at(step.params, key, 'Value', 'attachmentsByRange', '{0, 1}');
}

/**
 * The generated workflow run on every corpus text: where it disagrees with shortcutDecision,
 * texts it sends changed, and one-time codes it sends (other than the documented gaps).
 */
function corpusRun(): { disagree: string[]; altered: string[]; otpsSent: string[]; sent: number } {
  const { wf } = workflow();
  const results = SHORTCUT_CORPUS.map((text) => ({ text, ran: runWorkflow(wf, text) }));
  const sent = results.flatMap(({ text, ran }) => (ran.sent ? [{ text, body: ran.body }] : []));
  return {
    disagree: results
      .filter(({ text, ran }) => ran.sent !== (shortcutDecision(text) === 'send'))
      .map((r) => r.text),
    altered: sent.filter(({ text, body }) => body.text !== text).map((r) => r.text),
    otpsSent: sent.filter(({ text }) => isOtp(text) && !PHONE_GAPS.has(text)).map((r) => r.text),
    sent: sent.length,
  };
}

/**
 * The corpus run as Messages from `sender` (what the Message trigger hands the shortcut on an
 * iPhone): texts whose call differs from the plain-text run, and sent bodies that are not the
 * Message's Content and Sender.
 */
function messageRun(sender: string): { differ: string[]; wrongBody: string[]; sent: number } {
  const { wf } = workflow();
  const results = SHORTCUT_CORPUS.map((text) => ({
    text,
    plain: runWorkflow(wf, text).sent,
    message: runWorkflow(wf, { message: text, sender }),
  }));
  const sent = results.flatMap(({ text, message }) => (message.sent ? [{ text, body: message.body }] : []));
  return {
    differ: results.filter((r) => r.plain !== r.message.sent).map((r) => r.text),
    wrongBody: sent
      .filter(({ text, body }) => body.text !== text || body.sender !== sender)
      .map((r) => r.text),
    sent: sent.length,
  };
}

describe('the nett Shortcut workflow', () => {
  it('starts with a Message trigger: when I receive a message where Message contains a single space', () => {
    const { wf } = workflow();
    const trigger = obj(only(list(wf.WFWorkflowTriggers), 'trigger'));
    const conditions = obj(at(trigger, 'WFTriggerSerializedParameters', 'WFMessageConditions'));
    expect({
      identifier: trigger.WFTriggerIdentifier,
      parameters: Object.keys(obj(trigger.WFTriggerSerializedParameters)),
      serialization: conditions.WFSerializationType,
      table: conditions.Value,
      uuid: TRIGGER_UUID.test(String(trigger.WFTriggerUUID)),
    }).toStrictEqual({
      identifier: 'WFMessageTrigger',
      parameters: ['WFMessageConditions'],
      serialization: 'WFContentPredicateTableTemplate',
      table: {
        WFActionParameterFilterPrefix: 1,
        WFActionParameterFilterTemplates: [
          { Operator: 1, Property: 'Message', Removable: false, Values: { Text: ' ' } },
        ],
        WFContentPredicateBoundedDate: false,
      },
      uuid: true,
    });
  });

  it('keeps the trigger beside the actions: v3’s root plus the trigger, and no new step', () => {
    const { wf, actions } = workflow();
    expect({
      keys: Object.keys(wf).toSorted(),
      first: actions[0]?.id,
      triggerSteps: actions.filter((a) => a.id.toLowerCase().includes('trigger')).length,
    }).toStrictEqual({
      keys: [...V3_ROOT_KEYS, 'WFWorkflowTriggers'].toSorted(),
      first: 'comment',
      triggerSteps: 0,
    });
  });

  it('makes the same call on a Message from the trigger as on plain text, and sends its Content and Sender', () => {
    const fromBank = messageRun('COMBANK');
    const noSender = messageRun('');
    expect({
      fromBank: [fromBank.differ, fromBank.wrongBody],
      noSender: [noSender.differ, noSender.wrongBody],
    }).toStrictEqual({ fromBank: [[], []], noSender: [[], []] });
    expect([fromBank.sent, noSender.sent]).toStrictEqual([corpusRun().sent, corpusRun().sent]);
  });

  it('runs the flow in order: text, sender, clean, OTP stop, non-alert stop, date, token, POST, nothing', () => {
    // prettier-ignore
    const expected = [
      'comment',
      'conditional', 'setvariable', 'conditional', 'detect.text', 'setvariable', 'conditional',
      'gettext', 'setvariable', 'conditional', 'setvariable', 'conditional', 'conditional',
      'text.replace', 'text.replace',
      'text.match', 'conditional',
      'text.match', 'conditional', 'exit', 'conditional', 'conditional',
      'text.match', 'conditional', 'exit', 'conditional', 'conditional',
      'conditional', 'conditional',
      'text.match', 'conditional', 'exit', 'conditional', 'conditional',
      'format.date', 'gettext', 'downloadurl', 'nothing',
    ];
    expect(workflow().actions.map((a) => a.id)).toStrictEqual(expected);
  });

  // Match Text is an App Intent action: `pattern` is its parameter (default [0-9a-zA-Z], which matches
  // almost anything); the legacy key is written too.
  it('cleans the text, then matches each step’s pattern on the right text', () => {
    const { actions } = workflow();
    const replaces = actions.filter((a) => a.id === 'text.replace');
    const matches = actions.filter((a) => a.id === 'text.match');
    const visible = replaces[0]?.params.UUID;
    const checked = replaces[1]?.params.UUID;
    expect({
      replaces: replaces.map((r) => [
        r.params.WFReplaceTextFind,
        r.params.WFReplaceTextReplace,
        r.params.WFReplaceTextRegularExpression,
        input(r, 'WFInput'),
      ]),
      patterns: matches.map((m) => [m.params.pattern, m.params.WFMatchTextPattern, m.params.caseSensitive]),
      on: matches.map((m) => at(input(m, 'text'), 'OutputUUID')),
    }).toStrictEqual({
      replaces: [
        [SHORTCUT_PATTERNS.invisible, '', true, { Type: 'Variable', VariableName: 'text' }],
        [
          SHORTCUT_PATTERNS.footer,
          ' ',
          true,
          { Type: 'ActionOutput', OutputUUID: visible, OutputName: 'Updated Text' },
        ],
      ],
      patterns: [
        [SHORTCUT_PATTERNS.otp, SHORTCUT_PATTERNS.otp, false],
        [SHORTCUT_PATTERNS.moneyAlert, SHORTCUT_PATTERNS.moneyAlert, false],
        [SHORTCUT_PATTERNS.codeLeft, SHORTCUT_PATTERNS.codeLeft, false],
        [SHORTCUT_PATTERNS.alert, SHORTCUT_PATTERNS.alert, false],
      ],
      on: [visible, visible, checked, visible],
    });
  });

  it('makes the same call as shortcutDecision on every text of the corpus, and sends a text as it came', () => {
    const run = corpusRun();
    expect({ disagree: run.disagree, altered: run.altered, otpsSent: run.otpsSent }).toStrictEqual({
      disagree: [],
      altered: [],
      otpsSent: [],
    });
    expect(run.sent).toBeGreaterThan(100);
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
    expect(controlFlow(actions)).toStrictEqual(Array.from({ length: 6 }, () => [0, 1, 2]));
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

  it('ships only https: an http URL is for local --out builds', () => {
    expect([
      shippedUrlProblem('https://project.example.test/functions/v1/ingest'),
      shippedUrlProblem('http://127.0.0.1:54321/functions/v1/ingest'),
    ]).toStrictEqual([
      null,
      'the shipped shortcut must call an https ingest URL, not http://127.0.0.1:54321/functions/v1/ingest (http is for --out builds only)',
    ]);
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
