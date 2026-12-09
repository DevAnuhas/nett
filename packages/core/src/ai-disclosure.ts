/**
 * What Nett tells people about its AI (docs/ai.md §8, D-117), in one place for every app: the web's
 * sign-up, its one-time notice and Settings, the iPhone app (exported to NettKit the way the legal
 * links are), and the privacy page and MCP docs, which quote it. The person's consent records the
 * version they saw (`profiles.ai_consent_version`); AI runs only for the current version.
 *
 * The version changes when the data sent or its disclosure changes. Live calls require approved
 * wording, separate authorization to enable inference, and the person's agreement to this version.
 *
 * Pure data: no imports, runtime-agnostic.
 */

export interface AiDisclosure {
  /** Recorded with the person's consent. */
  version: string;
  /** False until the owner approves the words. */
  approved: boolean;
  title: string;
  intro: string;
  /** "What Nett sends to OpenAI". */
  sentHeading: string;
  sent: readonly string[];
  /** Fields excluded when Nett builds a request. */
  neverSentHeading: string;
  neverSent: readonly string[];
  /** The switch, in one sentence. */
  control: string;
  /**
   * True only on a disclosure whose words cover learning statement and bank message formats
   * (LEARNING_SENT). Learning runs only while the current, approved disclosure says so.
   */
  learnsFormats?: true;
}

export const AI_DISCLOSURE = {
  version: '2026-12-09',
  approved: true,
  title: 'How Nett uses AI',
  intro:
    'Nett uses OpenAI to automatically file payments it is confident about and asks you about the rest. When you choose Something else, it turns what you write into a proposal. AI cannot edit the recorded amount of a payment or set a balance. New entries, splits and links from your explanation are applied only after you confirm them. A connected agent with write access can confirm a proposal on your behalf.',
  sentHeading: 'What Nett sends to OpenAI',
  sent: [
    'To suggest a category, Nett sends a cleaned merchant or payment description, whether money went in or out, the currency, and the country Sri Lanka. Nett uses a generic description for bank transfers and bank payments without a merchant name. Cleaned descriptions may contain names Nett did not recognise.',
    'Nett sends the names of your spending categories.',
    'In Something else, Nett sends your explanation and follow-up answers, including names. Nett asks you to describe what happened in your own words and refuses recognised bank alerts, one-time codes, and labelled account numbers and balances. It also sends the payment and its amount and date, nearby payments it could be linked to, the names of your people, and relevant facts you asked Nett to remember. These can include names.',
  ],
  neverSentHeading: 'Fields Nett leaves out',
  neverSent: [
    'Structured account and card identifiers, balances, raw bank messages, bank references and phone numbers.',
    'Your profile name, email address and internal record IDs. Nett also scrubs recognised name words and number patterns from the descriptions and labels it supplies.',
    'Payments outside the window it checks for this question. Keep account numbers and other private identifiers out of the words you enter.',
  ],
  control:
    'Nett uses AI only after you agree. You can switch it off in Settings. When it is off, Nett uses your own rules and earlier answers and asks you about the rest.',
} as const satisfies AiDisclosure;

/** The version a consent must name for AI to run. */
export const AI_DISCLOSURE_VERSION: string = AI_DISCLOSURE.version;

/**
 * What learning formats sends (docs/learned-formats.md §2), in the one set of words every app
 * shows: the draft below lists them, and the web's learn step renders them as they are. Each
 * sentence is what `packages/server/src/contracts-formats.ts` sends, literally.
 */
export const LEARNING_SENT = {
  statements:
    'When you import a statement in a layout Nett hasn’t learned, Nett sends up to 19 rows from the top of the file: the words above its table, its column headings and its first rows. Every number is replaced first, and so are the names of months and days, so no amount, balance, date or account number goes. The other words are sent as the bank printed them. They can include merchant names, the names of people you paid, and your name and address as the bank printed them, except the words of your profile name, which Nett removes.',
  messages:
    'When Nett meets a bank message in a wording it hasn’t learned, it sends that one message and its sender’s name, with every number and every month and day name replaced. Its other words are sent as the bank wrote them and can include merchant names and the names of people. One-time codes and messages about codes, passwords, sign-ins or security are never sent.',
  repeats:
    'Once Nett has learned a layout or a wording, later statements and messages in it are read on Nett’s own servers without AI.',
} as const;

/**
 * The draft disclosure for learning formats: not approved, not shown, not exported to the iPhone
 * app, and no consent can name it. When the owner approves the words, this becomes `AI_DISCLOSURE`
 * (version without `-draft`, `approved: true`), people agree again, and only then can format
 * learning be switched on (`packages/server/src/formats/config.ts`).
 */
export const AI_DISCLOSURE_FORMATS_DRAFT = {
  version: '2026-12-10-draft',
  approved: false,
  title: AI_DISCLOSURE.title,
  intro: `${AI_DISCLOSURE.intro} Nett also uses OpenAI to learn the layout of a bank’s statements and messages that it can’t read yet.`,
  sentHeading: AI_DISCLOSURE.sentHeading,
  sent: [...AI_DISCLOSURE.sent, LEARNING_SENT.statements, LEARNING_SENT.messages, LEARNING_SENT.repeats],
  neverSentHeading: AI_DISCLOSURE.neverSentHeading,
  neverSent: [
    'Structured account and card identifiers, balances, bank references and phone numbers. One-time codes and security messages.',
    AI_DISCLOSURE.neverSent[1],
    AI_DISCLOSURE.neverSent[2],
  ],
  control: AI_DISCLOSURE.control,
  learnsFormats: true,
} as const satisfies AiDisclosure;
