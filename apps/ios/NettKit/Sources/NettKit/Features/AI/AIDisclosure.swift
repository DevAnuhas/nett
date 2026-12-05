import Foundation

/// What Nett tells people about its AI (docs/ai.md §8, D-117), as core says it for every app
/// (`AI_DISCLOSURE`, packages/core/src/ai-disclosure.ts): shown at sign-up, in the one-time notice
/// and in Settings. The person's consent records `version`; AI runs only for the current one.
/// `AIDisclosureTests` holds this to core through the fixture apps/ios/scripts/export-ai-disclosure.ts
/// writes, which CI checks against core. Draft words until the owner approves them (`approved`).
public struct AIDisclosure: Codable, Hashable, Sendable {
  public let version: String
  /// False until the owner approves the words.
  public let approved: Bool
  public let title: String
  public let intro: String
  public let sentHeading: String
  public let sent: [String]
  public let neverSentHeading: String
  public let neverSent: [String]
  /// The switch, in one sentence.
  public let control: String

  public static let current = AIDisclosure(
    version: "2026-12-05-draft",
    approved: false,
    title: "How Nett uses AI",
    intro:
      "Nett asks OpenAI to suggest a category for payments it can’t file by your rules or your earlier answers, and to read what you write when you choose Something else. AI only suggests: it never changes an amount or a balance, and nothing you write changes your ledger until you confirm it.",
    sentHeading: "What Nett sends to OpenAI",
    sent: [
      "The merchant or description on a payment, as your bank wrote it, with whether money went in or out, its currency, and that it’s in Sri Lanka.",
      "The names of your spending categories.",
      "When you choose Something else: what you write, including any names in it, the payment and its amount, nearby payments it could be linked to, the names of your people, and what you asked Nett to remember about them.",
    ],
    neverSentHeading: "What never leaves Nett",
    neverSent: [
      "Your account or card numbers, or your balances.",
      "The text of your bank messages, or reference and phone numbers.",
      "Your name, email address or anything else that says who you are.",
      "Payments that have nothing to do with the question.",
    ],
    control:
      "AI is on unless you switch it off in Settings. When it’s off, Nett files payments by your rules and asks you about the rest."
  )
}
