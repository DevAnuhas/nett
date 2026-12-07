import Foundation

// What Nett remembers, and the person's AI switch and consent (docs/ai.md §7, §8): the app API's
// shapes, mirroring packages/server/src/contracts-ai.ts. The routes come with phase B.

/// A remembered split: weights (whole numbers, at least one above zero), so it scales to the next
/// bill.
public struct RememberedSplit: Codable, Hashable, Sendable {
  public struct Share: Codable, Hashable, Sendable {
    public var personId: String
    public var name: String
    public var weight: Int

    public init(personId: String, name: String, weight: Int) {
      self.personId = personId
      self.name = name
      self.weight = weight
    }
  }

  public var category: NamedCategory
  public var myWeight: Int
  public var shares: [Share]

  public init(category: NamedCategory, myWeight: Int, shares: [Share]) {
    self.category = category
    self.myWeight = myWeight
    self.shares = shares
  }

  /// The split as an edit sends it back: the rule action's split (`Split`), ids only.
  public var input: Split {
    Split(
      categoryId: category.id, shares: shares.map { PersonShare(personId: $0.personId, weight: $0.weight) },
      myWeight: myWeight)
  }
}

/// One thing Nett remembers.
public struct MemoryFact: Codable, Hashable, Sendable, Identifiable {
  public struct Person: Codable, Hashable, Sendable {
    public var personId: String
    public var name: String

    public init(personId: String, name: String) {
      self.personId = personId
      self.name = name
    }
  }

  /// Where it came from. Both ids are set for every fact in this batch (each comes from Remember);
  /// they may be null for a later source.
  public struct Source: Codable, Hashable, Sendable {
    public var transactionId: String?
    public var proposalId: String?
    public var date: String

    public init(transactionId: String?, proposalId: String?, date: String) {
      self.transactionId = transactionId
      self.proposalId = proposalId
      self.date = date
    }
  }

  public var id: String
  /// The fact in plain words, editable.
  public var fact: String
  /// What the person wrote, as they wrote it. Never edited.
  public var originalWords: String
  public var merchant: MerchantIdentity?
  public var people: [Person]
  /// Nil: later AI context only. Set: pre-fills the next payment to this merchant.
  public var split: RememberedSplit?
  public var source: Source
  public var createdAt: String
  public var updatedAt: String

  public init(
    id: String, fact: String, originalWords: String, merchant: MerchantIdentity?, people: [Person],
    split: RememberedSplit?, source: Source, createdAt: String, updatedAt: String
  ) {
    self.id = id
    self.fact = fact
    self.originalWords = originalWords
    self.merchant = merchant
    self.people = people
    self.split = split
    self.source = source
    self.createdAt = createdAt
    self.updatedAt = updatedAt
  }
}

/// Remember's flat wire object carries the saved fact and any previous split it replaced.
public struct RememberResult: Codable, Hashable, Sendable {
  public struct Replacement: Codable, Hashable, Sendable {
    public let factId: String
    public let fact: String

    public init(factId: String, fact: String) {
      self.factId = factId
      self.fact = fact
    }
  }

  public let fact: MemoryFact
  public let replaced: Replacement?

  public init(fact: MemoryFact, replaced: Replacement? = nil) {
    self.fact = fact
    self.replaced = replaced
  }

  private enum CodingKeys: String, CodingKey { case replaced }

  public init(from decoder: any Decoder) throws {
    fact = try MemoryFact(from: decoder)
    let fields = try decoder.container(keyedBy: CodingKeys.self)
    replaced = try fields.decodeIfPresent(Replacement.self, forKey: .replaced)
  }

  public func encode(to encoder: any Encoder) throws {
    try fact.encode(to: encoder)
    var fields = encoder.container(keyedBy: CodingKeys.self)
    try fields.encode(replaced, forKey: .replaced)
  }
}

/// `GET /v1/memory`: newest first.
public struct MemoryFacts: Codable, Hashable, Sendable {
  public var facts: [MemoryFact]

  public init(facts: [MemoryFact]) {
    self.facts = facts
  }
}

/// `PATCH /v1/memory/:id`: some of the fact's words and its split.
/// - `fact`: nil leaves it; 1-280 characters after trimming.
/// - `split`: nil leaves it, `.null` makes the fact context only, `.value` sets the split (a split
///   needs a merchant; the server refuses one without).
public struct MemoryFactPatch: Codable, Hashable, Sendable {
  public var fact: String?
  public var split: Nullable<Split>?

  public init(fact: String? = nil, split: Nullable<Split>? = nil) {
    self.fact = fact
    self.split = split
  }

  private enum CodingKeys: String, CodingKey {
    case fact, split
  }

  /// A missing key leaves the field as it is; `split: null` clears it (Nullable).
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encodeIfPresent(fact, forKey: .fact)
    try container.encodeIfPresent(split, forKey: .split)
  }
}

// MARK: The switch and consent (GET / PATCH /v1/me)

/// The disclosure version the person saw, and when (stamped by the server).
public struct AIConsent: Codable, Hashable, Sendable {
  public var version: String
  public var at: String

  public init(version: String, at: String) {
    self.version = version
    self.at = at
  }
}

/// The profile's AI fields (docs/ai.md §8, D-123), as `ProfileView` carries them once the app API
/// sends them.
public struct AIProfileFields: Codable, Hashable, Sendable {
  /// The person's switch. On by default; off means rules and questions only.
  public var aiEnabled: Bool
  /// The version they agreed to and when; nil until they have agreed to one.
  public var aiConsent: AIConsent?
  /// Whether their consent counts, by the server's own rule (the gate's): it names the current
  /// disclosure, or there is none and people from before AI need no notice. "Agreed" is read from
  /// this, never from a version built into the app, so an older build never gets it wrong.
  public var aiConsented: Bool
  /// The disclosure version the server holds as current.
  public var aiDisclosureVersion: String

  public init(aiEnabled: Bool, aiConsent: AIConsent?, aiConsented: Bool, aiDisclosureVersion: String) {
    self.aiEnabled = aiEnabled
    self.aiConsent = aiConsent
    self.aiConsented = aiConsented
    self.aiDisclosureVersion = aiDisclosureVersion
  }

  /// This build's disclosure is the one the server holds as current, so it can be shown to agree
  /// to. Another version can't be: the app asks for an update instead of offering Agree.
  public func showsCurrentDisclosure(builtIn: String = AIDisclosure.current.version) -> Bool {
    aiDisclosureVersion == builtIn
  }
}

/// What phase B adds to `PATCH /v1/me`. The app sends the disclosure version it showed; the server
/// refuses any but the current one and stamps the time itself.
public struct AISettingsPatch: Codable, Hashable, Sendable {
  public struct Consent: Codable, Hashable, Sendable {
    public var version: String

    public init(version: String) {
      self.version = version
    }
  }

  public var aiEnabled: Bool?
  public var aiConsent: Consent?

  public init(aiEnabled: Bool? = nil, aiConsent: Consent? = nil) {
    self.aiEnabled = aiEnabled
    self.aiConsent = aiConsent
  }

  private enum CodingKeys: String, CodingKey {
    case aiEnabled, aiConsent
  }

  /// Only what changes is sent.
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encodeIfPresent(aiEnabled, forKey: .aiEnabled)
    try container.encodeIfPresent(aiConsent, forKey: .aiConsent)
  }
}
