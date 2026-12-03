/**
 * The "nett" iPhone Shortcut as a Shortcuts workflow plist (docs/shortcut.md). Pure: the same
 * inputs always give the same plist, so the committed unsigned file only changes when the flow,
 * the patterns, the URL or the version do.
 *
 *   1. Text   = Shortcut Input's Content when it has one (a Message), else Get Text from Input.
 *   2. Sender = Shortcut Input's Sender when it has one, else empty.
 *   3. Text matches the OTP pattern           -> Stop (codes never leave the phone).
 *   4. Text does not match the alert pattern  -> Stop (personal messages never leave the phone).
 *   5. received_at = Current Date as ISO 8601 with time.
 *   6. Token = a Text action filled by an Import Question when the shortcut is added.
 *   7. POST { text, sender, received_at } as JSON with "Authorization: Bearer <token>".
 *   8. Nothing: no result is shown, no notification.
 *
 * Action identifiers, parameter keys and serialisation types are those of Apple's own gallery
 * shortcuts (WorkflowKit.framework/Resources/Gallery.bundle on macOS), the parameter keys named
 * in WorkflowKit's and ActionKit's localisation tables, and, for Match Text (an App Intent action),
 * ActionKit's Actions.intentdefinition.
 */
import { SHORTCUT_ALERT_PATTERN, SHORTCUT_OTP_PATTERN } from '../../packages/core/src/parsers/shortcut.ts';

/** A property-list value: what plutil writes from JSON (no dates or data are needed here). */
export type Plist = string | number | boolean | readonly Plist[] | Dict;
// oxlint-disable-next-line typescript/consistent-indexed-object-style -- recursive: a Record alias of Plist would be circular
interface Dict {
  readonly [key: string]: Plist;
}

export interface ShortcutInputs {
  /** The ingest endpoint, e.g. https://<ref>.supabase.co/functions/v1/ingest. */
  ingestUrl: string;
  /** Bumped on every change to the shipped file (served as /shortcuts/nett-v<version>.shortcut). */
  version: number;
}

export const IMPORT_QUESTION = 'Paste your nett device token';

/** Shortcuts' "has any value" / "does not have any value" conditions. */
const HAS_ANY_VALUE = 100;
const HAS_NO_VALUE = 101;

/** If / Otherwise / End If markers of one conditional block. */
const IF = 0;
const OTHERWISE = 1;
const END_IF = 2;

/** Every input type Shortcuts offers as "Any", plus Messages (the Message automation's input). */
const INPUT_CLASSES = [
  'WFAppContentItem',
  'WFAppStoreAppContentItem',
  'WFArticleContentItem',
  'WFContactContentItem',
  'WFDateContentItem',
  'WFEmailAddressContentItem',
  'WFFolderContentItem',
  'WFGenericFileContentItem',
  'WFImageContentItem',
  'WFiTunesProductContentItem',
  'WFLocationContentItem',
  'WFDCMapsLinkContentItem',
  'WFAVAssetContentItem',
  'WFPDFContentItem',
  'WFPhoneNumberContentItem',
  'WFRichTextContentItem',
  'WFSafariWebPageContentItem',
  'WFStringContentItem',
  'WFURLContentItem',
  'WFMessageContentItem',
] as const;

/** A fixed, valid UUID per step ("nett" in the first group), so output never changes by itself. */
function uuid(n: number): string {
  return `6E657474-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const ID = {
  getText: uuid(1),
  emptySender: uuid(2),
  otpMatch: uuid(3),
  alertMatch: uuid(4),
  date: uuid(5),
  token: uuid(6),
  post: uuid(7),
  ifContent: uuid(8),
  ifSender: uuid(9),
  ifOtp: uuid(10),
  ifNotAlert: uuid(11),
} as const;

// ------------------------------------------------------------------------------------------
// Values: attachments (one variable) and token strings (text with variables in it)
// ------------------------------------------------------------------------------------------

/** The Shortcut Input, optionally one of its properties (Content, Sender). */
function shortcutInput(property?: string): Dict {
  return property === undefined
    ? { Type: 'ExtensionInput' }
    : {
        Type: 'ExtensionInput',
        Aggrandizements: [{ Type: 'WFPropertyVariableAggrandizement', PropertyName: property }],
      };
}

function actionOutput(outputUuid: string, outputName: string): Dict {
  return { Type: 'ActionOutput', OutputUUID: outputUuid, OutputName: outputName };
}

function namedVariable(name: string): Dict {
  return { Type: 'Variable', VariableName: name };
}

function attachment(value: Dict): Dict {
  return { Value: value, WFSerializationType: 'WFTextTokenAttachment' };
}

/** Text with variables: each variable is U+FFFC in the string, located by its UTF-16 range. */
function tokenString(...parts: readonly (string | Dict)[]): Dict {
  let text = '';
  const attachments: Record<string, Dict> = {};
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part;
    } else {
      attachments[`{${text.length}, 1}`] = part;
      text += '￼';
    }
  }
  return {
    Value:
      Object.keys(attachments).length === 0
        ? { string: text }
        : { string: text, attachmentsByRange: attachments },
    WFSerializationType: 'WFTextTokenString',
  };
}

/** A dictionary of text fields (Get Contents of URL headers and JSON body). */
function textDictionary(fields: readonly (readonly [string, Dict])[]): Dict {
  return {
    Value: {
      WFDictionaryFieldValueItems: fields.map(([key, value]) => ({
        WFItemType: 0,
        WFKey: tokenString(key),
        WFValue: value,
      })),
    },
    WFSerializationType: 'WFDictionaryFieldValue',
  };
}

// ------------------------------------------------------------------------------------------
// Actions
// ------------------------------------------------------------------------------------------

function action(identifier: string, parameters: Dict = {}): Dict {
  return {
    WFWorkflowActionIdentifier: `is.workflow.actions.${identifier}`,
    WFWorkflowActionParameters: parameters,
  };
}

function comment(text: string): Dict {
  return action('comment', { WFCommentActionText: text });
}

/** If <subject> has (or has no) value / Otherwise / End If around `then`. */
function ifValue(group: string, subject: Dict, condition: number, then: readonly Dict[]): Dict[] {
  return [
    action('conditional', {
      GroupingIdentifier: group,
      WFControlFlowMode: IF,
      WFCondition: condition,
      WFInput: { Type: 'Variable', Variable: attachment(subject) },
    }),
    ...then,
    action('conditional', { GroupingIdentifier: group, WFControlFlowMode: OTHERWISE }),
    action('conditional', { GroupingIdentifier: group, WFControlFlowMode: END_IF }),
  ];
}

function setVariable(name: string, value: Dict): Dict {
  return action('setvariable', { WFVariableName: name, WFInput: attachment(value) });
}

/**
 * Match Text is an App Intent action: its parameters are the intent's `text`, `pattern` and
 * `caseSensitive` (ActionKit's Actions.intentdefinition), and without a pattern it would fall back
 * to its default, [0-9a-zA-Z], which matches almost anything. macOS 27.2 still reads the legacy
 * WFMatchTextPattern key too (v1, which had only that, filtered correctly there). Both are
 * written, so no Shortcuts version can fall back to the default.
 */
function matchText(id: string, pattern: string): Dict {
  return action('text.match', {
    UUID: id,
    text: tokenString(namedVariable('text')),
    pattern,
    caseSensitive: false,
    WFMatchTextPattern: pattern,
    WFMatchTextCaseSensitive: false,
  });
}

function textAction(id: string, value: string): Dict {
  return action('gettext', { UUID: id, WFTextActionText: tokenString(value) });
}

function parseUrl(value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new RangeError(`not a URL: ${value}`);
  }
}

function assertInputs(inputs: ShortcutInputs): void {
  const url = parseUrl(inputs.ingestUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new RangeError('the ingest URL must be http(s)');
  }
  if (!Number.isSafeInteger(inputs.version) || inputs.version < 1) {
    throw new RangeError(`version must be a positive whole number: ${inputs.version}`);
  }
}

function actions(inputs: ShortcutInputs): Dict[] {
  return [
    comment(
      `nett v${inputs.version}: sends bank alerts to nett. It stops on one-time codes and on anything that is not a bank alert, so those never leave this phone.`,
    ),
    // 1. The text: a Message's Content, or the input itself as text (a test run, a shared text).
    action('conditional', {
      GroupingIdentifier: ID.ifContent,
      WFControlFlowMode: IF,
      WFCondition: HAS_ANY_VALUE,
      WFInput: { Type: 'Variable', Variable: attachment(shortcutInput('Content')) },
    }),
    setVariable('text', shortcutInput('Content')),
    action('conditional', { GroupingIdentifier: ID.ifContent, WFControlFlowMode: OTHERWISE }),
    action('detect.text', { UUID: ID.getText, WFInput: attachment(shortcutInput()) }),
    setVariable('text', actionOutput(ID.getText, 'Text')),
    action('conditional', { GroupingIdentifier: ID.ifContent, WFControlFlowMode: END_IF }),
    // 2. The sender, when the input has one.
    textAction(ID.emptySender, ''),
    setVariable('sender', actionOutput(ID.emptySender, 'Text')),
    ...ifValue(ID.ifSender, shortcutInput('Sender'), HAS_ANY_VALUE, [
      setVariable('sender', shortcutInput('Sender')),
    ]),
    // 3. One-time codes stop here.
    matchText(ID.otpMatch, SHORTCUT_OTP_PATTERN),
    ...ifValue(ID.ifOtp, actionOutput(ID.otpMatch, 'Matches'), HAS_ANY_VALUE, [action('exit')]),
    // 4. Anything that is not a bank alert stops here.
    matchText(ID.alertMatch, SHORTCUT_ALERT_PATTERN),
    ...ifValue(ID.ifNotAlert, actionOutput(ID.alertMatch, 'Matches'), HAS_NO_VALUE, [action('exit')]),
    // 5-7. Send it.
    action('format.date', {
      UUID: ID.date,
      WFDateFormatStyle: 'ISO 8601',
      WFISO8601IncludeTime: true,
      WFDate: tokenString({ Type: 'CurrentDate' }),
    }),
    textAction(ID.token, ''),
    action('downloadurl', {
      UUID: ID.post,
      WFURL: tokenString(inputs.ingestUrl),
      WFHTTPMethod: 'POST',
      ShowHeaders: true,
      WFHTTPHeaders: textDictionary([
        ['Authorization', tokenString('Bearer ', actionOutput(ID.token, 'Text'))],
      ]),
      WFHTTPBodyType: 'JSON',
      WFJSONValues: textDictionary([
        ['text', tokenString(namedVariable('text'))],
        ['sender', tokenString(namedVariable('sender'))],
        ['received_at', tokenString(actionOutput(ID.date, 'Formatted Date'))],
      ]),
    }),
    // 8. No result, no notification.
    action('nothing'),
  ];
}

/** The workflow plist for `inputs`. Throws RangeError on a bad URL or version. */
export function buildNettShortcut(inputs: ShortcutInputs): Dict {
  assertInputs(inputs);
  const steps = actions(inputs);
  const tokenIndex = steps.findIndex((a) => {
    const params = a.WFWorkflowActionParameters;
    return (
      typeof params === 'object' &&
      params !== null &&
      !Array.isArray(params) &&
      Reflect.get(params, 'UUID') === ID.token
    );
  });
  return {
    WFQuickActionSurfaces: [],
    WFWorkflowActions: steps,
    WFWorkflowClientVersion: '2302.0.4',
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowIcon: { WFWorkflowIconGlyphNumber: 61_592, WFWorkflowIconStartColor: 431_817_727 },
    WFWorkflowImportQuestions: [
      {
        ActionIndex: tokenIndex,
        Category: 'Parameter',
        DefaultValue: '',
        ParameterKey: 'WFTextActionText',
        Text: IMPORT_QUESTION,
      },
    ],
    WFWorkflowInputContentItemClasses: INPUT_CLASSES,
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTypes: [],
  };
}
