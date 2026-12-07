/**
 * AI questions and memory (docs/ai.md, D-117): what the web, the MCP server and the app API share.
 * Split out of contracts.ts like the other contracts-*.ts files; contracts.ts exports every name.
 * The model boundary (what is sent to OpenAI and what comes back) is in contracts-ai-model.ts.
 *
 * Pinned for phase A: nothing here is implemented yet. Phase B implements the use-cases
 * (`AiUseCases`, `AiProfileUseCases`); the app API wraps them 1:1, and MCP tools carry the same
 * names (docs/ai.md §10). Additive changes are fine; renames and shape changes need a decision.
 *
 * Conventions (as contracts.ts): Money is integer minor units; dates 'YYYY-MM-DD'; instants ISO
 * 8601; ids UUID strings. Fields that may be absent are present with null, never left out.
 *
 * Enums that may gain values, each with its rule for a client that meets one it doesn't know
 * (docs/ai.md §10.3): a draft kind (no Confirm), a follow-up kind (show its question, treat it as
 * unclear), a provenance (none, no label), a refusal and an unavailable reason (show the message).
 * Every other enum here is closed, so clients decode them strictly.
 */
import type { Money, RuleAction } from '@nett/core/types.ts';
import type { ProfileView } from './contracts.ts';
import type { UndoRefusal } from './contracts-undo.ts';
import type { ProfilePatch } from './access.ts';
import type { AiUnavailableReason } from './errors.ts';
import type { AiPorts } from './contracts-ai-model.ts';
import type { Actor, Ctx, Sql } from './db.ts';

// ------------------------------------------------------------------------------------------
// Questions: where the pre-selected answer came from
// ------------------------------------------------------------------------------------------

/**
 * Where a question's pre-selected option came from, shown in words, never as a percentage:
 * - rule: "Your rule" (a rule of the person's matched, but could not file the payment itself);
 * - confirmed: "You confirmed this before" (the person's own earlier answer for this merchant);
 * - suggested: "Suggested" (the AI's top category, below the auto-file thresholds);
 * - none: nothing is pre-selected; the options keep today's best-guess order.
 * May gain values: a client treats one it doesn't know as none, with no label.
 */
export type QuestionProvenance = 'rule' | 'confirmed' | 'suggested' | 'none';

/** The pairing is part of the contract: an option is pre-selected exactly when there is a provenance. */
export type QuestionPreselection =
  | { provenance: 'none'; preselectedOptionId: null }
  | { provenance: Exclude<QuestionProvenance, 'none'>; preselectedOptionId: string };

/**
 * What phase B adds to `QuestionCard` (and so to a question group's representative): the
 * pre-selection, and a remembered split ready to confirm. Null when no remembered split matches.
 */
export type QuestionAiFields = QuestionPreselection & {
  proposal: RememberedSplitProposal | null;
};

// ------------------------------------------------------------------------------------------
// Proposals: the exact entries a confirm would write
// ------------------------------------------------------------------------------------------

/**
 * How a share of a payment is settled:
 * - owes: the person owes it (their balance goes up);
 * - gift: the person paid for nothing; the share is the owner's cost, filed with their own share;
 * - already_paid: the person owes it and has paid it, by a linked payment or in cash.
 */
export type ShareRelation = 'owes' | 'gift' | 'already_paid';

/**
 * A person in a proposal: someone in the person's list, or someone new that Confirm creates. `key`
 * names a new person within one proposal only ('new:1'); it is never a database id.
 */
export type ProposalPerson =
  | { kind: 'existing'; personId: string; name: string }
  | { kind: 'new'; key: string; name: string };

/** Confirm creates this person (a follow-up asked first: "Who is …?"). */
export interface NewPersonDraft {
  kind: 'new_person';
  key: string;
  name: string;
}

/** One person's part of the payment. */
export interface PaymentShare {
  person: ProposalPerson;
  amount: Money;
  relation: ShareRelation;
}

/**
 * The payment the question is about (money out), filed as the owner's share plus each person's.
 * total = (myShare's amount, or zero) + every share's amount, exactly. Gift shares go to the
 * category with the owner's share; owes and already_paid shares go to the person.
 */
export interface PaymentDraft {
  kind: 'payment';
  transactionId: string;
  date: string;
  description: string;
  total: Money;
  /**
   * The category line: the owner's own share (zero when only gift shares go there) and the
   * category it and every gift share are filed to. Null exactly when nothing goes to a category:
   * the owner paid only for others and no share is a gift.
   */
  myShare: { categoryId: string; categoryName: string; amount: Money } | null;
  shares: PaymentShare[];
}

/** An existing payment into one of the owner's places, filed as a person paying them back. */
export interface RepaymentDraft {
  kind: 'repayment';
  transactionId: string;
  date: string;
  description: string;
  person: ProposalPerson;
  amount: Money;
}

/** A new cash entry Confirm writes: money between a person and the cash wallet. */
export interface CashDraft {
  kind: 'cash';
  date: string;
  person: ProposalPerson;
  amount: Money;
  direction: 'they_paid_me' | 'i_paid_them';
  /** The cash place the money moves on. */
  accountId: string;
  accountName: string;
}

/**
 * What the proposal does to one person's balance, all drafts together (+ they owe the owner more,
 * - less). A change, not a balance: it stays exact however the balance moves before Confirm.
 */
export interface PersonBalanceDraft {
  kind: 'person_balance';
  person: ProposalPerson;
  change: Money;
}

/**
 * One line of the preview. Confirm writes exactly the drafts the preview showed, never a fresh
 * reading. May gain kinds: a client that meets one it does not know must not offer Confirm (it
 * cannot show what would be written); it offers the question's normal options instead.
 */
export type ProposalDraft = NewPersonDraft | PaymentDraft | RepaymentDraft | CashDraft | PersonBalanceDraft;

/**
 * Why the AI needs another answer before anything can be confirmed:
 * - new_person: a name that is not in the person's list ("Who is Saman?");
 * - owes_or_gift: whether someone owes their share or it was a gift;
 * - amounts: the shares do not add up to the payment;
 * - unclear: the AI's own question.
 * May gain values: a client shows the question of one it doesn't know and treats it as unclear.
 */
export type FollowUpKind = 'new_person' | 'owes_or_gift' | 'amounts' | 'unclear';

export interface FollowUp {
  /** One plain sentence, shown as text (never markup). */
  question: string;
  kind: FollowUpKind;
}

/**
 * A split the person may keep for next time; weights, so it scales to the next bill. Weights are
 * non-negative integers with at least one above zero (`allocate`'s rule, as in a rule's split).
 */
export interface RememberedSplit {
  category: { id: string; name: string };
  myWeight: number;
  shares: { personId: string; name: string; weight: number }[];
}

/** "Remember this for next time?", offered with a proposal and saved only by Remember, after Confirm. */
export interface RememberOffer {
  /** The fact in plain words: "Server bills are split equally with Ama and Kamal." */
  fact: string;
  /** The merchant identity it applies to (the normalised merchant), when it is about one. */
  merchant: { key: string; label: string } | null;
  people: ProposalPerson[];
  /** Null: a fact for later AI context only, never a pre-fill. Weights as in `RememberedSplit`. */
  split: {
    category: { id: string; name: string };
    myWeight: number;
    shares: { person: ProposalPerson; weight: number }[];
  } | null;
}

/** What every proposal view carries. `version` goes up by one with every answer. */
export interface ProposalView {
  proposalId: string;
  version: number;
  preview: ProposalDraft[];
}

/**
 * The answer to Explain and to Answer (the same shape; Answer keeps the id and raises the version).
 * - understood false: nothing usable came out; preview is empty. The client keeps the person's
 *   text and offers the question's normal options (or the follow-up, when there is one).
 * - followUp set: Confirm is refused until it is answered; the preview shows what is known so far.
 */
export interface ExplainResult extends ProposalView {
  understood: boolean;
  followUp: FollowUp | null;
  remember: RememberOffer | null;
}

/** A remembered split matched to this question's payment by merchant: a pre-fill, never applied. */
export interface RememberedSplitProposal extends ProposalView {
  factId: string;
  fact: string;
}

export interface ExplainQuestionInput {
  questionId: string;
  /** The person's own words, 1-1,000 characters after trimming. Sent to OpenAI as written. */
  text: string;
  now?: Date;
}

export interface AnswerProposalInput {
  proposalId: string;
  /** The version whose follow-up is being answered. A changed version refuses `moved_on`. */
  version?: number;
  /** The answer to the follow-up, or more words, 1-1,000 characters after trimming. */
  text: string;
  now?: Date;
}

export interface ConfirmProposalInput {
  proposalId: string;
  /**
   * The version the preview showed. Required on the app API's route; optional here and in MCP.
   * When sent, Confirm refuses (`conflict`, refusal `moved_on`) if the proposal has moved on since.
   */
  version?: number;
}

/** What Confirm wrote. `created` and `changed` name every entry Undo takes back. */
export interface ConfirmResult {
  proposalId: string;
  created: { kind: 'cash' | 'new_person'; id: string }[];
  changed: { kind: 'payment' | 'repayment'; transactionId: string }[];
  undo: { proposalId: string; version: number };
}

export interface UndoProposalInput {
  proposalId: string;
  /** `ConfirmResult.undo.version`: the version that was confirmed. */
  version: number;
}

export interface UndoResult {
  proposalId: string;
  /** False when an earlier Undo had already taken it back (a retry): nothing changed. */
  undone: boolean;
  /** New cash entries, voided (they stay in history). */
  voided: string[];
  /** Changed payments, back as they were before Confirm, each with its question open again. */
  restored: string[];
  /** People Confirm created, archived (nothing else used them). */
  archivedPeople: string[];
}

export interface RememberProposalInput {
  proposalId: string;
}

/**
 * What Remember saved, and the fact it replaced when the merchant already had a split (one split
 * per merchant keeps matching deterministic; docs/ai.md §5.8). The replaced fact is deleted with its
 * people links, so `replaced` carries its words for the person to read. Null when nothing was
 * replaced, and on a repeat.
 */
export interface RememberResult extends MemoryFact {
  replaced: { factId: string; fact: string } | null;
}

/**
 * Why a proposal call was refused (NettError `conflict`, `detail.refusal`; the message says it in
 * words). Undo also refuses with `UndoRefusal` when an entry was touched since Confirm.
 * - moved_on: a newer version exists than the one sent;
 * - follow_up_pending: Confirm while the follow-up is unanswered;
 * - stale: the payment or a linked payment changed since the preview: explain it again;
 * - confirmed: Answer after Confirm;
 * - not_confirmed: Undo or Remember before Confirm;
 * - undone: Confirm, Answer or Remember after Undo;
 * - nothing_to_remember: Remember on a proposal with no offer;
 * - already_remembered: Remember again after the fact it made was deleted.
 * May gain values, as may `UndoRefusal`: a client shows the message of one it doesn't know.
 */
export type ProposalRefusal =
  | 'moved_on'
  | 'follow_up_pending'
  | 'stale'
  | 'confirmed'
  | 'not_confirmed'
  | 'undone'
  | 'nothing_to_remember'
  | 'already_remembered';

export type ProposalConflict = ProposalRefusal | UndoRefusal;

/**
 * The two AI error bodies on the wire (the app API's envelope, `{ error: … }`, 409 both): the
 * NettError's `detail.reason` and `detail.refusal`, named the same everywhere (docs/ai.md §10.2).
 */
export type AiApiError =
  | { code: 'ai_unavailable'; message: string; reason: AiUnavailableReason }
  | { code: 'conflict'; message: string; refusal: ProposalConflict };

// ------------------------------------------------------------------------------------------
// Memory: what Nett remembers
// ------------------------------------------------------------------------------------------

export interface MemoryFact {
  id: string;
  /** The structured fact in plain words, editable. */
  fact: string;
  /** What the person wrote, as they wrote it. Never edited. */
  originalWords: string;
  merchant: { key: string; label: string } | null;
  people: { personId: string; name: string }[];
  /** Null: later AI context only. Set: pre-fills the next payment to this merchant. */
  split: RememberedSplit | null;
  /**
   * Where it came from: the payment, the confirmed proposal, and the payment's date. Both ids are
   * always set in this batch (every fact comes from Remember); they are nullable so a later source
   * (a fact typed in Settings, say) needs no contract change.
   */
  source: {
    transactionId: string | null;
    proposalId: string | null;
    date: string;
  };
  createdAt: string;
  updatedAt: string;
}

/** A remembered split as an edit sends it: the rule action's split, without its type (same weights rule). */
export type RememberedSplitInput = Omit<Extract<RuleAction, { type: 'split' }>, 'type'>;

export interface UpdateMemoryFactInput {
  factId: string;
  /** 1-280 characters after trimming. */
  fact?: string;
  /** Null makes it context only. A remembered split needs a merchant (invalid_input otherwise). */
  split?: RememberedSplitInput | null;
}

export interface DeleteMemoryFactInput {
  factId: string;
}

// ------------------------------------------------------------------------------------------
// The switch and consent (on the profile: GET / PATCH /v1/me)
// ------------------------------------------------------------------------------------------

/** The disclosure the person saw (`@nett/core/ai-disclosure.ts` version) and when, stamped by the server. */
export interface AiConsent {
  version: string;
  at: string;
}

/** What phase B adds to `ProfileView`. */
export interface AiProfileFields {
  /** The person's switch. On by default. Off: rules and questions only. */
  aiEnabled: boolean;
  /** Null until the person has seen a disclosure. */
  aiConsent: AiConsent | null;
  /**
   * Whether the consent counts, by the AI gate's own rule: it names the current disclosure (or there
   * is none and people who signed up before AI need no notice). Clients read "agreed" from this,
   * never from a version built into them (D-123).
   */
  aiConsented: boolean;
  /**
   * The disclosure version this server holds as current. A client whose own disclosure is another
   * version can't show the current text, so it asks for an update instead of offering to agree.
   */
  aiDisclosureVersion: string;
}

/**
 * What phase B adds to `ProfilePatch`. The client sends the disclosure version it showed; the
 * server refuses any but the current one (invalid_input) and stamps the time itself.
 */
export interface AiSettingsPatch {
  aiEnabled?: boolean;
  aiConsent?: { version: string };
}

// ------------------------------------------------------------------------------------------
// Use-cases
// ------------------------------------------------------------------------------------------

/** The audit actions Explain and Answer may write: one per caller (the app API, MCP, the web). */
export type ExplainAuditAction = 'app.explain_question' | 'mcp.explain_question' | 'web.explain_question';
export type AnswerAuditAction = 'app.answer_proposal' | 'mcp.answer_proposal' | 'web.answer_proposal';

/**
 * Who calls Explain or Answer, and the action the use-case audits the call under. The use-case
 * writes that one row itself, outcome ok or error with the code (and the reason or refusal), so
 * a caller never audits it again; a body the caller refuses before calling is audited by the
 * caller under the same action (as `account.delete` works). The actor and the action travel
 * together because both belong to the caller (as in demoSignIn's audit), and so the use-case keeps
 * to four parameters.
 */
export interface AiCaller<A extends ExplainAuditAction | AnswerAuditAction> {
  actor: Actor;
  audit: { action: A };
}

/**
 * The AI use-cases, as phase B implements them (`packages/server/src/ai.ts`, held to this type by
 * a type test). Names match the MCP tools and the app API's audit actions (docs/ai.md §10).
 *
 * explainQuestion and answerProposal call OpenAI for up to about 15 seconds, so they do not take a
 * `Ctx`: no transaction may stay open across that call. Each runs a short read transaction, the
 * model call, then a short write transaction, through `sql` as the caller's actor, audits itself
 * under the caller's action (`AiCaller`), and refuses with `ai_unavailable` (detail.reason) when
 * the AI cannot answer. Wrap them like accountDeletion.deleteAccount, never in `audited(...)`,
 * which holds a transaction around its callback and retries it (a retry would call OpenAI again).
 */
export interface AiUseCases {
  explainQuestion: (
    sql: Sql,
    caller: AiCaller<ExplainAuditAction>,
    ports: AiPorts,
    input: ExplainQuestionInput,
  ) => Promise<ExplainResult>;
  answerProposal: (
    sql: Sql,
    caller: AiCaller<AnswerAuditAction>,
    ports: AiPorts,
    input: AnswerProposalInput,
  ) => Promise<ExplainResult>;
  /** Idempotent: confirming a confirmed proposal again returns the first result. */
  confirmProposal: (ctx: Ctx, input: ConfirmProposalInput) => Promise<ConfirmResult>;
  /** Idempotent; refused if any entry was touched since Confirm. */
  undoProposal: (ctx: Ctx, input: UndoProposalInput) => Promise<UndoResult>;
  /** Only after Confirm, once: a repeat returns the fact it made. */
  rememberProposal: (ctx: Ctx, input: RememberProposalInput) => Promise<RememberResult>;
  /** Newest first. */
  listMemory: (ctx: Ctx) => Promise<MemoryFact[]>;
  updateMemoryFact: (ctx: Ctx, input: UpdateMemoryFactInput) => Promise<MemoryFact>;
  /**
   * Idempotent: a deleted fact, an unknown id and another person's (RLS can't tell them apart)
   * all change nothing and succeed.
   */
  deleteMemoryFact: (ctx: Ctx, input: DeleteMemoryFactInput) => Promise<void>;
}

/**
 * Reading and setting the switch and consent: the existing profile use-cases, extended in phase B
 * (access.getProfile, access.updateProfile), so GET and PATCH /v1/me stay one call each.
 */
export interface AiProfileUseCases {
  getProfile: (ctx: Ctx) => Promise<ProfileView & AiProfileFields>;
  updateProfile: (ctx: Ctx, patch: ProfilePatch & AiSettingsPatch) => Promise<ProfileView & AiProfileFields>;
}
