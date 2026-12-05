/**
 * A small interpreter for the actions the Nett Shortcut uses, so tests can run the generated
 * workflow on a text and see whether it sends it. Match Text and Replace Text use JavaScript
 * RegExps here (the patterns are written in the subset ICU reads alike; scripts/shortcut/check-icu.ts
 * runs the same decision in ICU).
 *
 * The input is either a plain text, with no Content or Sender property (a test run, a shared text,
 * `shortcuts run --input-path`), or a Message, which the shortcut's Message trigger hands it on an
 * iPhone: its Content and Sender properties are the text and the sender. The trigger itself is a
 * header beside the actions (WFWorkflowTriggers), not a step, so it never runs here.
 */
import { shortcutRegExp } from '@nett/core/parsers/shortcut.ts';

type Obj = Record<string, unknown>;

export type RunResult =
  | { sent: false }
  | { sent: true; body: Record<string, string>; headers: Record<string, string> };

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

/** What a run starts from: a plain text, or a Message (from the shortcut's Message trigger). */
export type ShortcutInput = string | { message: string; sender: string };

interface State {
  input: ShortcutInput;
  vars: Map<string, string>;
  outputs: Map<string, string[]>;
}

/** The Shortcut Input, or one of its properties (a plain text has none). */
function shortcutInputValue(input: ShortcutInput, aggrandizements: unknown): string[] {
  if (aggrandizements === undefined) return [typeof input === 'string' ? input : input.message];
  const property = obj(list(aggrandizements)[0]).PropertyName;
  if (typeof input === 'string') return [];
  if (property === 'Content') return [input.message];
  if (property === 'Sender') return [input.sender];
  throw new Error(`unknown Message property ${String(property)}`);
}

/** The value of one attachment: a named variable, an action output, the input or the date. */
function attachmentValue(state: State, a: Obj): string[] {
  if (a.Type === 'Variable') return [state.vars.get(String(a.VariableName)) ?? ''];
  if (a.Type === 'ActionOutput') return state.outputs.get(String(a.OutputUUID)) ?? [];
  if (a.Type === 'CurrentDate') return ['2026-12-03T17:00:00+05:30'];
  if (a.Type === 'ExtensionInput') return shortcutInputValue(state.input, a.Aggrandizements);
  throw new Error(`unknown attachment ${String(a.Type)}`);
}

/** A WFTextTokenString or WFTextTokenAttachment as text (several values joined by newlines). */
function textOf(state: State, param: unknown): string {
  if (typeof param === 'string') return param;
  const p = obj(param);
  const value = obj(p.Value);
  if (p.WFSerializationType === 'WFTextTokenAttachment') return attachmentValue(state, value).join('\n');
  const text = typeof value.string === 'string' ? value.string : '';
  const ranges = value.attachmentsByRange === undefined ? {} : obj(value.attachmentsByRange);
  let out = '';
  // Ranges count UTF-16 code units, as NSString does.
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    const at = ranges[`{${i}, 1}`];
    out += ch === '\uFFFC' && at !== undefined ? attachmentValue(state, obj(at)).join('\n') : ch;
  }
  return out;
}

/** An If's subject: the values of its variable (empty list = no value). */
function subjectValues(state: State, input: unknown): string[] {
  const variable = obj(obj(input).Variable);
  return attachmentValue(state, obj(variable.Value)).filter((v) => v !== '');
}

function conditionHolds(state: State, params: Obj): boolean {
  const any = subjectValues(state, params.WFInput).length > 0;
  if (params.WFCondition === 100) return any;
  if (params.WFCondition === 101) return !any;
  throw new Error(`unknown condition ${String(params.WFCondition)}`);
}

/** Index of the Otherwise or End If of `group` after `from`. */
function findMode(actions: readonly Obj[], from: number, group: unknown, modes: readonly number[]): number {
  for (let i = from + 1; i < actions.length; i += 1) {
    const p = obj(actions[i]?.WFWorkflowActionParameters);
    if (p.GroupingIdentifier === group && modes.includes(Number(p.WFControlFlowMode))) return i;
  }
  throw new Error(`unclosed If ${String(group)}`);
}

function dictionary(state: State, param: unknown): Record<string, string> {
  const items = list(obj(obj(param).Value).WFDictionaryFieldValueItems);
  return Object.fromEntries(
    items.map((item) => [textOf(state, obj(item).WFKey), textOf(state, obj(item).WFValue)]),
  );
}

/** Runs the workflow's actions on a plain text or a Message. */
export function runWorkflow(workflow: Obj, input: ShortcutInput): RunResult {
  const actions = list(workflow.WFWorkflowActions).map((a) => obj(a));
  const state: State = { input, vars: new Map(), outputs: new Map() };
  let i = 0;
  while (i < actions.length) {
    const action = actions[i] ?? {};
    const id = String(action.WFWorkflowActionIdentifier).replace('is.workflow.actions.', '');
    const p = obj(action.WFWorkflowActionParameters);
    const uuid = typeof p.UUID === 'string' ? p.UUID : null;
    const output = (values: string[]): void => {
      if (uuid !== null) state.outputs.set(uuid, values);
    };
    switch (id) {
      case 'comment':
      case 'format.date':
      case 'nothing': {
        if (id === 'format.date') output(['2026-12-03T17:00:00+05:30']);
        break;
      }
      case 'conditional': {
        const mode = Number(p.WFControlFlowMode);
        if (mode === 0 && !conditionHolds(state, p)) i = findMode(actions, i, p.GroupingIdentifier, [1, 2]);
        else if (mode === 1) i = findMode(actions, i, p.GroupingIdentifier, [2]);
        break;
      }
      case 'setvariable': {
        state.vars.set(String(p.WFVariableName), textOf(state, p.WFInput));
        break;
      }
      case 'detect.text':
      case 'gettext': {
        output([textOf(state, id === 'gettext' ? p.WFTextActionText : p.WFInput)]);
        break;
      }
      case 'text.replace': {
        const re = shortcutRegExp(String(p.WFReplaceTextFind));
        const global = new RegExp(re.source, `${re.flags}g`);
        output([textOf(state, p.WFInput).replaceAll(global, String(p.WFReplaceTextReplace))]);
        break;
      }
      case 'text.match': {
        const re = shortcutRegExp(String(p.pattern));
        output([...textOf(state, p.text).matchAll(new RegExp(re.source, `${re.flags}g`))].map((m) => m[0]));
        break;
      }
      case 'exit': {
        return { sent: false };
      }
      case 'downloadurl': {
        return {
          sent: true,
          body: dictionary(state, p.WFJSONValues),
          headers: dictionary(state, p.WFHTTPHeaders),
        };
      }
      default: {
        throw new Error(`the interpreter does not know ${id}`);
      }
    }
    i += 1;
  }
  return { sent: false };
}
