/**
 * The "nett" iPhone Shortcut as a Shortcuts workflow plist (docs/shortcut.md). Pure: the same
 * inputs always give the same plist, so the committed unsigned file only changes when the flow,
 * the patterns, the URL or the version do.
 *
 *   0. The trigger (iOS 27): "When I receive a message where Message contains" a single space, so
 *      practically every text runs it. A header beside the actions, not a step: it hands the
 *      message to the shortcut as its input, and the steps below decide what is sent.
 *   1. Text   = Shortcut Input's Content when it has one (a Message), else Get Text from Input.
 *   2. Sender = Shortcut Input's Sender when it has one, else empty.
 *   3. visible = Text without zero-width characters and soft hyphens; checked = visible without
 *      the banks' do-not-share footers (Replace Text, ICU).
 *   4. Stop on a one-time code: visible mentions one, unless it is a money alert with nothing
 *      code-like left in checked (the server's isOtp, step for step).
 *   5. Stop unless visible matches a bank alert signature.
 *   6. received_at = Current Date as ISO 8601 with time.
 *   7. Token = a Text action filled by an Import Question when the shortcut is added.
 *   8. POST { text, sender, received_at } as JSON with "Authorization: Bearer <token>".
 *   9. Nothing: no result is shown, no notification.
 *
 * The patterns and the decision are packages/core/src/parsers/shortcut.ts (`shortcutDecision`).
 *
 * Action identifiers, parameter keys and serialisation types are those of Apple's own gallery
 * shortcuts (WorkflowKit.framework/Resources/Gallery.bundle on macOS), the parameter keys named
 * in WorkflowKit's and ActionKit's localisation tables, and, for Match Text (an App Intent action),
 * ActionKit's Actions.intentdefinition. The trigger header's keys are in macOS 27.2's WorkflowKit and
 * in exported iOS and macOS 27 automation shortcuts; see `messageTrigger`.
 */
import { SHORTCUT_PATTERNS } from '../../packages/core/src/parsers/shortcut.ts';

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
  visible: uuid(12),
  checked: uuid(13),
  moneyMatch: uuid(14),
  codeLeftMatch: uuid(15),
  ifNotMoney: uuid(16),
  ifCodeLeft: uuid(17),
  trigger: uuid(18),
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
function matchText(id: string, pattern: string, on: Dict): Dict {
  return action('text.match', {
    UUID: id,
    text: tokenString(on),
    pattern,
    caseSensitive: false,
    WFMatchTextPattern: pattern,
    WFMatchTextCaseSensitive: false,
  });
}

/** Replace Text with a regular expression (ICU, like Match Text), every match, case-insensitive. */
function replaceText(id: string, on: Dict, find: string, replaceWith: string): Dict {
  return action('text.replace', {
    UUID: id,
    WFInput: tokenString(on),
    WFReplaceTextFind: find,
    WFReplaceTextReplace: replaceWith,
    WFReplaceTextRegularExpression: true,
    WFReplaceTextCaseSensitive: false,
  });
}

function textAction(id: string, value: string): Dict {
  return action('gettext', { UUID: id, WFTextActionText: tokenString(value) });
}

/** The Message trigger's filter row: "Message" "contains" this text. */
const MESSAGE_PROPERTY = 'Message';
const CONTAINS = 1;
/** One space: every text with a space runs the shortcut, so the steps do the filtering. */
const ANY_TEXT_WITH_A_SPACE = ' ';

/**
 * iOS 27's Message trigger, the shortcut's first line: "When I receive a message where Message
 * contains ␣". The root key WFWorkflowTriggers holds it (identifier, serialized parameters, UUID);
 * the filter is a content predicate table, one row of property, operator and value. Shortcuts
 * showed this file's trigger as "Message contains ' '" on import (macOS 27.2, 4 Dec 2026).
 *
 * Whether it runs is not in the file: an imported trigger arrives with its Automation switch off
 * and Confirm Before Run on, and the person turns it on (docs/shortcut.md).
 */
function messageTrigger(): Dict {
  return {
    WFTriggerIdentifier: 'WFMessageTrigger',
    WFTriggerSerializedParameters: {
      WFMessageConditions: {
        Value: {
          WFActionParameterFilterPrefix: 1,
          WFActionParameterFilterTemplates: [
            {
              Operator: CONTAINS,
              Property: MESSAGE_PROPERTY,
              Removable: false,
              Values: { Text: ANY_TEXT_WITH_A_SPACE },
            },
          ],
          WFContentPredicateBoundedDate: false,
        },
        WFSerializationType: 'WFContentPredicateTableTemplate',
      },
    },
    WFTriggerUUID: ID.trigger,
  };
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

/** The text with invisible characters removed (step 3's first Replace Text). */
const VISIBLE = actionOutput(ID.visible, 'Updated Text');

function actions(inputs: ShortcutInputs): Dict[] {
  return [
    comment(
      `nett v${inputs.version}: sends bank alerts to nett. It stops on one-time codes and only sends texts that look like a bank alert; nett keeps only real alerts.`,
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
    // 3. What is checked: no invisible characters (visible), and no do-not-share footers (checked).
    replaceText(ID.visible, namedVariable('text'), SHORTCUT_PATTERNS.invisible, ''),
    replaceText(ID.checked, VISIBLE, SHORTCUT_PATTERNS.footer, ' '),
    // 4. One-time codes stop here: any mention, unless it is a money alert whose only mention was
    //    its footer (the server's isOtp, step for step).
    matchText(ID.otpMatch, SHORTCUT_PATTERNS.otp, VISIBLE),
    ...ifValue(ID.ifOtp, actionOutput(ID.otpMatch, 'Matches'), HAS_ANY_VALUE, [
      matchText(ID.moneyMatch, SHORTCUT_PATTERNS.moneyAlert, VISIBLE),
      ...ifValue(ID.ifNotMoney, actionOutput(ID.moneyMatch, 'Matches'), HAS_NO_VALUE, [action('exit')]),
      matchText(ID.codeLeftMatch, SHORTCUT_PATTERNS.codeLeft, actionOutput(ID.checked, 'Updated Text')),
      ...ifValue(ID.ifCodeLeft, actionOutput(ID.codeLeftMatch, 'Matches'), HAS_ANY_VALUE, [action('exit')]),
    ]),
    // 5. Anything that is not a bank alert stops here.
    matchText(ID.alertMatch, SHORTCUT_PATTERNS.alert, VISIBLE),
    ...ifValue(ID.ifNotAlert, actionOutput(ID.alertMatch, 'Matches'), HAS_NO_VALUE, [action('exit')]),
    // 6-8. Send it (the text as it arrived: the server cleans it itself).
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
    // 9. No result, no notification.
    action('nothing'),
  ];
}

/**
 * Why a URL may not go into the shipped shortcut: it must be https. An http URL is only for a
 * local verification build (`--out`), which never reaches the repo or the site.
 */
export function shippedUrlProblem(ingestUrl: string): string | null {
  return parseUrl(ingestUrl).protocol === 'https:'
    ? null
    : `the shipped shortcut must call an https ingest URL, not ${ingestUrl} (http is for --out builds only)`;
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
    WFWorkflowTriggers: [messageTrigger()],
    WFWorkflowTypes: [],
  };
}
