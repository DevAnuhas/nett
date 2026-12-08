import Foundation

// AI questions (docs/ai.md, D-117): a question's pre-selection, "Something else" in the person's
// own words, and the proposal it becomes. The app API's shapes, mirroring
// packages/server/src/contracts-ai.ts. The routes come with phase B; nothing calls them yet.
//
// Every union decodes leniently (OpenStringEnum, docs/ios/ARCHITECTURE.md §9). The contract names
// five that may gain values (docs/ai.md §10.3), each with its rule here; a value this build does
// not know anywhere in a preview means no Confirm (`ExplainResult.isConfirmable`).

// MARK: The question's pre-selection

/// Where a question's pre-selected option came from, said in words, never as a percentage.
/// An unknown value is treated as `none` (docs/ai.md §10.3): no label, nothing pre-selected.
public enum QuestionProvenance: OpenStringEnum {
  case rule, confirmed, suggested, none
  case unknown(String)

  public static let known: [QuestionProvenance] = [.rule, .confirmed, .suggested, .none]

  public var rawValue: String {
    switch self {
    case .rule: "rule"
    case .confirmed: "confirmed"
    case .suggested: "suggested"
    case .none: "none"
    case .unknown(let raw): raw
    }
  }

  /// The label next to the pre-selected option; nil for `none` and anything unknown.
  public var label: String? {
    switch self {
    case .rule: "Your rule"
    case .confirmed: "You confirmed this before"
    case .suggested: "Suggested"
    case .none, .unknown: nil
    }
  }
}

/// What phase B adds to a question card: the pre-selection and a remembered split ready to
/// confirm. The server pairs them (an option exactly when there is a provenance); the app trusts
/// the option only when the provenance has a label, so an unknown provenance pre-selects nothing.
public struct QuestionAIFields: Codable, Hashable, Sendable {
  public var provenance: QuestionProvenance
  public var preselectedOptionId: String?
  public var proposal: RememberedSplitProposal?

  public init(provenance: QuestionProvenance, preselectedOptionId: String?, proposal: RememberedSplitProposal?) {
    self.provenance = provenance
    self.preselectedOptionId = preselectedOptionId
    self.proposal = proposal
  }

  /// The option to show first and selected, or nil.
  public var preselected: String? { provenance.label == nil ? nil : preselectedOptionId }
}

// MARK: People and shares

/// How a share of a payment is settled.
public enum ShareRelation: OpenStringEnum {
  /// The person owes it (their balance goes up).
  case owes
  /// The person paid for nothing: the owner's cost, filed with their own share.
  case gift
  /// The person owes it and has paid it, by a linked payment or in cash.
  case alreadyPaid
  case unknown(String)

  public static let known: [ShareRelation] = [.owes, .gift, .alreadyPaid]

  public var rawValue: String {
    switch self {
    case .owes: "owes"
    case .gift: "gift"
    case .alreadyPaid: "already_paid"
    case .unknown(let raw): raw
    }
  }
}

/// A person in a proposal: someone in the person's list, or someone new that Confirm creates. A new
/// person's `key` ("new:1") names them within one proposal only; it is never a database id.
public enum ProposalPerson: Hashable, Sendable {
  case existing(personId: String, name: String)
  case new(key: String, name: String)

  public var name: String {
    switch self {
    case .existing(_, let name), .new(_, let name): name
    }
  }
}

extension ProposalPerson: Codable {
  private enum CodingKeys: String, CodingKey {
    case kind, personId, key, name
  }

  /// A kind this build does not know is a decoding error: a person Confirm would write must be one
  /// the preview can name (the contract keeps this union closed).
  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let name = try container.decode(String.self, forKey: .name)
    switch try container.decode(String.self, forKey: .kind) {
    case "existing": self = .existing(personId: try container.decode(String.self, forKey: .personId), name: name)
    case "new": self = .new(key: try container.decode(String.self, forKey: .key), name: name)
    case let kind:
      throw DecodingError.dataCorruptedError(
        forKey: .kind, in: container, debugDescription: "Unknown proposal person kind \(kind)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .existing(let personId, let name):
      try container.encode("existing", forKey: .kind)
      try container.encode(personId, forKey: .personId)
      try container.encode(name, forKey: .name)
    case .new(let key, let name):
      try container.encode("new", forKey: .kind)
      try container.encode(key, forKey: .key)
      try container.encode(name, forKey: .name)
    }
  }
}

/// One person's part of the payment.
public struct PaymentShare: Codable, Hashable, Sendable {
  public var person: ProposalPerson
  public var amount: Money
  public var relation: ShareRelation

  public init(person: ProposalPerson, amount: Money, relation: ShareRelation) {
    self.person = person
    self.amount = amount
    self.relation = relation
  }
}

// MARK: Drafts: the exact entries a Confirm writes

/// The owner's own share of a payment and the category it (and every gift share) goes to.
public struct MyShare: Codable, Hashable, Sendable {
  public var categoryId: String
  public var categoryName: String
  public var amount: Money

  public init(categoryId: String, categoryName: String, amount: Money) {
    self.categoryId = categoryId
    self.categoryName = categoryName
    self.amount = amount
  }
}

/// The payment the question is about, filed as the owner's share plus each person's.
/// total = (myShare's amount, or zero) + every share's amount, exactly.
public struct PaymentDraft: Codable, Hashable, Sendable {
  public var transactionId: String
  public var date: String
  public var description: String
  public var total: Money
  /// Nil exactly when nothing goes to a category: the owner paid only for others, and no share is
  /// a gift.
  public var myShare: MyShare?
  public var shares: [PaymentShare]

  public init(
    transactionId: String, date: String, description: String, total: Money, myShare: MyShare?, shares: [PaymentShare]
  ) {
    self.transactionId = transactionId
    self.date = date
    self.description = description
    self.total = total
    self.myShare = myShare
    self.shares = shares
  }

  private enum CodingKeys: String, CodingKey {
    case transactionId, date, description, total, myShare, shares
  }

  /// `myShare` is always present, as null when there is none (the contract's rule); encoding keeps it.
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(transactionId, forKey: .transactionId)
    try container.encode(date, forKey: .date)
    try container.encode(description, forKey: .description)
    try container.encode(total, forKey: .total)
    try container.encode(myShare, forKey: .myShare)
    try container.encode(shares, forKey: .shares)
  }
}

/// An existing payment into one of the owner's places, filed as a person paying them back.
public struct RepaymentDraft: Codable, Hashable, Sendable {
  public var transactionId: String
  public var date: String
  public var description: String
  public var person: ProposalPerson
  public var amount: Money

  public init(transactionId: String, date: String, description: String, person: ProposalPerson, amount: Money) {
    self.transactionId = transactionId
    self.date = date
    self.description = description
    self.person = person
    self.amount = amount
  }
}

/// Which way money moves on a new cash entry.
public enum CashDirection: OpenStringEnum {
  case theyPaidMe, iPaidThem
  case unknown(String)

  public static let known: [CashDirection] = [.theyPaidMe, .iPaidThem]

  public var rawValue: String {
    switch self {
    case .theyPaidMe: "they_paid_me"
    case .iPaidThem: "i_paid_them"
    case .unknown(let raw): raw
    }
  }
}

/// A new cash entry Confirm writes: money between a person and the cash wallet.
public struct CashDraft: Codable, Hashable, Sendable {
  public var date: String
  public var person: ProposalPerson
  public var amount: Money
  public var direction: CashDirection
  /// The cash place the money moves on.
  public var accountId: String
  public var accountName: String

  public init(
    date: String, person: ProposalPerson, amount: Money, direction: CashDirection, accountId: String,
    accountName: String
  ) {
    self.date = date
    self.person = person
    self.amount = amount
    self.direction = direction
    self.accountId = accountId
    self.accountName = accountName
  }
}

/// One line of the preview. Confirm writes exactly these, never a fresh reading. A kind this build
/// does not know is kept as it came (`unknown`), and the preview cannot be confirmed: the app
/// cannot show what it would write (docs/ai.md §5.5).
public enum ProposalDraft: Hashable, Sendable {
  /// Confirm creates this person (a follow-up asked first: "Who is …?").
  case newPerson(key: String, name: String)
  case payment(PaymentDraft)
  case repayment(RepaymentDraft)
  case cash(CashDraft)
  /// What the proposal does to one person's balance, all drafts together (+ they owe the owner
  /// more). A change, not a balance.
  case personBalance(person: ProposalPerson, change: Money)
  case unknown(kind: String, raw: JSONValue)

  /// False for a kind, or a value inside it, that this build does not know.
  public var isKnown: Bool {
    switch self {
    case .newPerson, .personBalance: true
    case .payment(let draft): draft.shares.allSatisfy(\.relation.isKnown)
    case .repayment: true
    case .cash(let draft): draft.direction.isKnown
    case .unknown: false
    }
  }
}

extension ProposalDraft: Codable {
  private enum CodingKeys: String, CodingKey {
    case kind, key, name, person, change
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let kind = try container.decode(String.self, forKey: .kind)
    switch kind {
    case "new_person":
      self = .newPerson(key: try container.decode(String.self, forKey: .key), name: try container.decode(String.self, forKey: .name))
    case "payment": self = .payment(try PaymentDraft(from: decoder))
    case "repayment": self = .repayment(try RepaymentDraft(from: decoder))
    case "cash": self = .cash(try CashDraft(from: decoder))
    case "person_balance":
      self = .personBalance(
        person: try container.decode(ProposalPerson.self, forKey: .person),
        change: try container.decode(Money.self, forKey: .change))
    default: self = .unknown(kind: kind, raw: try JSONValue(from: decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .newPerson(let key, let name):
      try container.encode("new_person", forKey: .kind)
      try container.encode(key, forKey: .key)
      try container.encode(name, forKey: .name)
    case .payment(let draft):
      try container.encode("payment", forKey: .kind)
      try draft.encode(to: encoder)
    case .repayment(let draft):
      try container.encode("repayment", forKey: .kind)
      try draft.encode(to: encoder)
    case .cash(let draft):
      try container.encode("cash", forKey: .kind)
      try draft.encode(to: encoder)
    case .personBalance(let person, let change):
      try container.encode("person_balance", forKey: .kind)
      try container.encode(person, forKey: .person)
      try container.encode(change, forKey: .change)
    case .unknown(_, let raw):
      try raw.encode(to: encoder)
    }
  }
}

// MARK: Follow-ups and the offer to remember

/// Why another answer is needed before anything can be confirmed. An unknown value is treated as
/// `unclear` (docs/ai.md §10.3): its `question` is shown as it came.
public enum FollowUpKind: OpenStringEnum {
  case newPerson, owesOrGift, amounts, unclear
  case unknown(String)

  public static let known: [FollowUpKind] = [.newPerson, .owesOrGift, .amounts, .unclear]

  public var rawValue: String {
    switch self {
    case .newPerson: "new_person"
    case .owesOrGift: "owes_or_gift"
    case .amounts: "amounts"
    case .unclear: "unclear"
    case .unknown(let raw): raw
    }
  }
}

public struct FollowUp: Codable, Hashable, Sendable {
  /// One plain sentence, shown as text (never markup).
  public var question: String
  public var kind: FollowUpKind

  public init(question: String, kind: FollowUpKind) {
    self.question = question
    self.kind = kind
  }
}

/// A category as the AI shapes name it.
public struct NamedCategory: Codable, Hashable, Sendable {
  public var id: String
  public var name: String

  public init(id: String, name: String) {
    self.id = id
    self.name = name
  }
}

/// The merchant identity a fact applies to: the normalised merchant and how to show it.
public struct MerchantIdentity: Codable, Hashable, Sendable {
  public var key: String
  public var label: String

  public init(key: String, label: String) {
    self.key = key
    self.label = label
  }
}

/// "Remember this for next time?", offered with a proposal, saved only by Remember after Confirm.
public struct RememberOffer: Codable, Hashable, Sendable {
  /// A share of the split by weight (whole numbers, at least one above zero).
  public struct Share: Codable, Hashable, Sendable {
    public var person: ProposalPerson
    public var weight: Int

    public init(person: ProposalPerson, weight: Int) {
      self.person = person
      self.weight = weight
    }
  }

  public struct OfferedSplit: Codable, Hashable, Sendable {
    public var category: NamedCategory
    public var myWeight: Int
    public var shares: [Share]

    public init(category: NamedCategory, myWeight: Int, shares: [Share]) {
      self.category = category
      self.myWeight = myWeight
      self.shares = shares
    }
  }

  /// The fact in plain words.
  public var fact: String
  public var merchant: MerchantIdentity?
  public var people: [ProposalPerson]
  /// Nil: a fact for later AI context only, never a pre-fill.
  public var split: OfferedSplit?

  public init(fact: String, merchant: MerchantIdentity?, people: [ProposalPerson], split: OfferedSplit?) {
    self.fact = fact
    self.merchant = merchant
    self.people = people
    self.split = split
  }
}

// MARK: Proposals

/// The answer to Explain and to Answer (the same shape; Answer keeps the id and raises the version).
public struct ExplainResult: Codable, Hashable, Sendable {
  public var proposalId: String
  public var version: Int
  public var preview: [ProposalDraft]
  /// False: nothing usable came out; the preview is empty and the app offers the question's
  /// normal options (or the follow-up, when there is one), keeping what the person wrote.
  public var understood: Bool
  /// Set: Confirm is refused until it is answered; the preview shows what is known so far.
  public var followUp: FollowUp?
  public var remember: RememberOffer?

  public init(
    proposalId: String, version: Int, preview: [ProposalDraft], understood: Bool, followUp: FollowUp?,
    remember: RememberOffer?
  ) {
    self.proposalId = proposalId
    self.version = version
    self.preview = preview
    self.understood = understood
    self.followUp = followUp
    self.remember = remember
  }

  /// Whether the app may offer Confirm: understood, nothing left to ask, something to write, and
  /// every line one this build can show (docs/ai.md §5.5).
  public var isConfirmable: Bool {
    understood && followUp == nil && !preview.isEmpty && preview.allSatisfy(\.isKnown)
  }
}

/// A remembered split matched to a question's payment by merchant: a pre-fill, never applied until
/// the person confirms it like any proposal.
public struct RememberedSplitProposal: Codable, Hashable, Sendable {
  public var proposalId: String
  public var version: Int
  public var preview: [ProposalDraft]
  public var factId: String
  public var fact: String

  public init(proposalId: String, version: Int, preview: [ProposalDraft], factId: String, fact: String) {
    self.proposalId = proposalId
    self.version = version
    self.preview = preview
    self.factId = factId
    self.fact = fact
  }

  /// Something to write, every line one this build can show.
  public var isConfirmable: Bool { !preview.isEmpty && preview.allSatisfy(\.isKnown) }
}

/// `POST /v1/questions/:id/explain`: the person's words, 1-1,000 characters after trimming.
public struct ExplainInput: Codable, Hashable, Sendable {
  public var text: String

  public init(text: String) {
    self.text = text
  }
}

/// `POST /v1/proposals/:id/answer`. The app includes the version whose follow-up it shows.
public struct AnswerProposalInput: Codable, Hashable, Sendable {
  public let text: String
  /// Older callers can omit this field.
  public let version: Int?

  public init(text: String, version: Int? = nil) {
    self.text = text
    self.version = version
  }
}

/// `POST /v1/proposals/:id/confirm` (required on the app API) and `/undo`: the version the preview
/// showed, or for Undo the version that was confirmed (`ConfirmResult.undo.version`).
public struct ProposalVersionInput: Codable, Hashable, Sendable {
  public var version: Int

  public init(version: Int) {
    self.version = version
  }
}

/// What Confirm wrote. `created` and `changed` name every entry Undo takes back.
public struct ConfirmResult: Codable, Hashable, Sendable {
  public struct Created: Codable, Hashable, Sendable {
    public var kind: String
    public var id: String

    public init(kind: String, id: String) {
      self.kind = kind
      self.id = id
    }
  }

  public struct Changed: Codable, Hashable, Sendable {
    public var kind: String
    public var transactionId: String

    public init(kind: String, transactionId: String) {
      self.kind = kind
      self.transactionId = transactionId
    }
  }

  public struct UndoHandle: Codable, Hashable, Sendable {
    public var proposalId: String
    public var version: Int

    public init(proposalId: String, version: Int) {
      self.proposalId = proposalId
      self.version = version
    }
  }

  public var proposalId: String
  public var created: [Created]
  public var changed: [Changed]
  /// What Undo sends.
  public var undo: UndoHandle

  public init(proposalId: String, created: [Created], changed: [Changed], undo: UndoHandle) {
    self.proposalId = proposalId
    self.created = created
    self.changed = changed
    self.undo = undo
  }
}

public struct UndoProposalResult: Codable, Hashable, Sendable {
  public var proposalId: String
  /// False when an earlier Undo had already taken it back: nothing changed.
  public var undone: Bool
  /// New cash entries, voided (they stay in history).
  public var voided: [String]
  /// Changed payments, back as they were, each with its question open again.
  public var restored: [String]
  /// People Confirm created, archived.
  public var archivedPeople: [String]

  public init(proposalId: String, undone: Bool, voided: [String], restored: [String], archivedPeople: [String]) {
    self.proposalId = proposalId
    self.undone = undone
    self.voided = voided
    self.restored = restored
    self.archivedPeople = archivedPeople
  }
}

// MARK: Refusals and AI unavailable

/// Why a proposal call was refused (a 409 `conflict`'s `refusal`, docs/ai.md §10.2): a
/// `ProposalRefusal` or an `UndoRefusal`. An unknown value shows the server's message.
public enum ProposalConflict: OpenStringEnum {
  case movedOn, followUpPending, stale, confirmed, notConfirmed, undone, nothingToRemember, alreadyRemembered
  case statement, bankMessage, linked, countedSince, changed, alreadyVoid
  case unknown(String)

  public static let known: [ProposalConflict] = [
    .movedOn, .followUpPending, .stale, .confirmed, .notConfirmed, .undone, .nothingToRemember, .alreadyRemembered,
    .statement, .bankMessage, .linked, .countedSince, .changed, .alreadyVoid,
  ]

  public var rawValue: String {
    switch self {
    case .movedOn: "moved_on"
    case .followUpPending: "follow_up_pending"
    case .stale: "stale"
    case .confirmed: "confirmed"
    case .notConfirmed: "not_confirmed"
    case .undone: "undone"
    case .nothingToRemember: "nothing_to_remember"
    case .alreadyRemembered: "already_remembered"
    case .statement: "statement"
    case .bankMessage: "bank_message"
    case .linked: "linked"
    case .countedSince: "counted_since"
    case .changed: "changed"
    case .alreadyVoid: "already_void"
    case .unknown(let raw): raw
    }
  }
}

/// Why the AI could not answer (a 409 `ai_unavailable`'s `reason`). Every case falls back to the
/// question's normal options; an unknown value shows the server's message (docs/ai.md §10.3).
public enum AIUnavailableReason: OpenStringEnum {
  case off, cap, outage, timeout
  case unknown(String)

  public static let known: [AIUnavailableReason] = [.off, .cap, .outage, .timeout]

  public var rawValue: String {
    switch self {
    case .off: "off"
    case .cap: "cap"
    case .outage: "outage"
    case .timeout: "timeout"
    case .unknown(let raw): raw
    }
  }
}
