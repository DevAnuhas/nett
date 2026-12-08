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

  /// A user can agree only to approved text matching the server's current version.
  func permitsAgreement(with serverVersion: String) -> Bool {
    approved && version == serverVersion
  }

  public static let current = AIDisclosure(
    version: "2026-12-09",
    approved: true,
    title: "How Nett uses AI",
    intro:
      "Nett uses OpenAI to automatically file payments it is confident about and asks you about the rest. When you choose Something else, it turns what you write into a proposal. AI cannot edit the recorded amount of a payment or set a balance. New entries, splits and links from your explanation are applied only after you confirm them. A connected agent with write access can confirm a proposal on your behalf.",
    sentHeading: "What Nett sends to OpenAI",
    sent: [
      "To suggest a category, Nett sends a cleaned merchant or payment description, whether money went in or out, the currency, and the country Sri Lanka. Nett uses a generic description for bank transfers and bank payments without a merchant name. Cleaned descriptions may contain names Nett did not recognise.",
      "Nett sends the names of your spending categories.",
      "In Something else, Nett sends your explanation and follow-up answers, including names. Nett asks you to describe what happened in your own words and refuses recognised bank alerts, one-time codes, and labelled account numbers and balances. It also sends the payment and its amount and date, nearby payments it could be linked to, the names of your people, and relevant facts you asked Nett to remember. These can include names.",
    ],
    neverSentHeading: "Fields Nett leaves out",
    neverSent: [
      "Structured account and card identifiers, balances, raw bank messages, bank references and phone numbers.",
      "Your profile name, email address and internal record IDs. Nett also scrubs recognised name words and number patterns from the descriptions and labels it supplies.",
      "Payments outside the window it checks for this question. Keep account numbers and other private identifiers out of the words you enter.",
    ],
    control:
      "Nett uses AI only after you agree. You can switch it off in Settings. When it is off, Nett uses your own rules and earlier answers and asks you about the rest."
  )
}
