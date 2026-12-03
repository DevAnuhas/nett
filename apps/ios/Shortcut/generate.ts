/**
 * The iOS 27 automation for nett for iPhone (docs/ios/ARCHITECTURE.md §5): a shortcut whose first
 * line is the trigger "When I receive a message where Message contains ' '" and whose one step is
 * the app's Save to nett action, with Message = the trigger's message content and Sender = its
 * sender. Writes the unsigned binary plist the owner signs (`shortcuts sign`, never here).
 *
 * The trigger keys are exactly the v4 generator's (`messageTrigger` in
 * scripts/shortcut/workflow.ts on build/shortcut-ios27): WFWorkflowTriggers →
 * WFMessageTrigger → WFMessageConditions predicate table, one "Message contains ' '" row. The
 * action is an App Intent action as exported shortcuts write them: identifier
 * `<bundle id>.<intent type>`, an AppIntentDescriptor (team, bundle id, app name, intent id) and
 * the intent's parameter names (`message`, `sender`). Identifiers come from
 * apps/ios/Config/Identity.xcconfig, so a changed bundle id or team only needs a re-run.
 *
 * Run: bun apps/ios/Shortcut/generate.ts           (writes nett-automation.unsigned.shortcut)
 *      bun apps/ios/Shortcut/generate.ts --check   (exits 1 when the committed file drifted)
 * macOS only (plutil).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { execFile } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { promisify } from 'node:util';

const run = promisify(execFile);

type Plist = string | number | boolean | readonly Plist[] | Dict;
// oxlint-disable-next-line typescript/consistent-indexed-object-style -- recursive: a Record alias of Plist would be circular
interface Dict {
  readonly [key: string]: Plist;
}

const ROOT = path.resolve(import.meta.dirname, '../../..');
const IDENTITY = path.join(ROOT, 'apps/ios/Config/Identity.xcconfig');
export const OUTPUT = path.join(ROOT, 'apps/ios/Shortcut/nett-automation.unsigned.shortcut');

/** The intent's Swift type name: App Intents identifies an intent by it. */
const INTENT = 'SaveToNettIntent';

export interface Identity {
  team: string;
  bundleId: string;
  displayName: string;
}

/** Reads `KEY = value` lines (comments and `$(VAR)` references resolved one level). */
export function readIdentity(text: string): Identity {
  const values = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/u, '').trim();
    const match = /^(?<key>[A-Z_][A-Z0-9_]*)\s*=\s*(?<value>.*)$/u.exec(line);
    const { key, value } = match?.groups ?? {};
    if (key !== undefined && value !== undefined) values.set(key, value.trim());
  }
  const resolve = (key: string): string => {
    const value = values.get(key);
    if (value === undefined || value === '') throw new Error(`${key} is missing from Identity.xcconfig`);
    return value.replaceAll(/\$\((?<name>[A-Z_][A-Z0-9_]*)\)/gu, (_all, name: string) => resolve(name));
  };
  return {
    team: resolve('DEVELOPMENT_TEAM'),
    bundleId: resolve('NETT_BUNDLE_ID_PREFIX'),
    displayName: resolve('NETT_DISPLAY_NAME'),
  };
}

/** A fixed, valid UUID per element ("nett", then "app" in the second group). */
function uuid(n: number): string {
  return `6E657474-0A00-4000-8000-${String(n).padStart(12, '0')}`;
}

const ID = { action: uuid(1), trigger: uuid(2) } as const;

/** Every input type Shortcuts offers as "Any", plus Messages (the trigger's input), as in v4. */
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

/** The Shortcut Input's property (the trigger's Message: Content, Sender), as v4 reads it. */
function shortcutInput(property: string): Dict {
  return {
    Type: 'ExtensionInput',
    Aggrandizements: [{ Type: 'WFPropertyVariableAggrandizement', PropertyName: property }],
  };
}

/** A text field holding one variable (U+FFFC at its UTF-16 range), as v4's tokenString writes it. */
function variableText(value: Dict): Dict {
  return {
    Value: { string: '￼', attachmentsByRange: { '{0, 1}': value } },
    WFSerializationType: 'WFTextTokenString',
  };
}

function comment(text: string): Dict {
  return {
    WFWorkflowActionIdentifier: 'is.workflow.actions.comment',
    WFWorkflowActionParameters: { WFCommentActionText: text },
  };
}

/** "When I receive a message where Message contains ' '": v4's trigger, key for key. */
function messageTrigger(): Dict {
  return {
    WFTriggerIdentifier: 'WFMessageTrigger',
    WFTriggerSerializedParameters: {
      WFMessageConditions: {
        Value: {
          WFActionParameterFilterPrefix: 1,
          WFActionParameterFilterTemplates: [
            { Operator: 1, Property: 'Message', Removable: false, Values: { Text: ' ' } },
          ],
          WFContentPredicateBoundedDate: false,
        },
        WFSerializationType: 'WFContentPredicateTableTemplate',
      },
    },
    WFTriggerUUID: ID.trigger,
  };
}

/** The app's Save to nett action, Message and Sender bound to the trigger's message. */
function saveToNett(identity: Identity): Dict {
  return {
    WFWorkflowActionIdentifier: `${identity.bundleId}.${INTENT}`,
    WFWorkflowActionParameters: {
      AppIntentDescriptor: {
        ActionRequiresAppInstallation: true,
        AppIntentIdentifier: INTENT,
        BundleIdentifier: identity.bundleId,
        Name: identity.displayName,
        TeamIdentifier: identity.team,
      },
      UUID: ID.action,
      message: variableText(shortcutInput('Content')),
      sender: variableText(shortcutInput('Sender')),
    },
  };
}

export function buildAutomation(identity: Identity): Dict {
  return {
    WFQuickActionSurfaces: [],
    WFWorkflowActions: [
      comment(
        'nett for iPhone: sends each bank alert to nett with the app’s Save to nett action. One-time codes and texts that are not bank alerts stop on this iPhone; nothing else is sent.',
      ),
      saveToNett(identity),
    ],
    WFWorkflowClientVersion: '2302.0.4',
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowIcon: { WFWorkflowIconGlyphNumber: 61_592, WFWorkflowIconStartColor: 431_817_727 },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: INPUT_CLASSES,
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTriggers: [messageTrigger()],
    WFWorkflowTypes: [],
  };
}

/** Object keys sorted, so a comparison never depends on key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

async function plutil(args: readonly string[]): Promise<string> {
  const { stdout } = await run('plutil', [...args], { encoding: 'utf8' });
  return stdout;
}

async function main(): Promise<void> {
  const workflow = buildAutomation(readIdentity(await readFile(IDENTITY, 'utf8')));
  if (process.argv.includes('--check')) {
    const committed: unknown = JSON.parse(await plutil(['-convert', 'json', '-o', '-', OUTPUT]));
    if (canonical(committed) !== canonical(workflow)) {
      process.stderr.write(
        'Shortcut/generate: nett-automation.unsigned.shortcut drifted from the generator or Identity.xcconfig.\n' +
          'Run: bun apps/ios/Shortcut/generate.ts\n',
      );
      process.exitCode = 1;
      return;
    }
    await plutil(['-lint', OUTPUT]);
    process.stdout.write('Shortcut/generate: up to date\n');
    return;
  }
  const scratch = await mkdtemp(path.join(tmpdir(), 'nett-automation-'));
  try {
    const json = path.join(scratch, 'automation.json');
    await writeFile(json, JSON.stringify(workflow));
    await plutil(['-convert', 'binary1', '-o', OUTPUT, json]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  process.stdout.write(await plutil(['-lint', OUTPUT]));
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
await main();
