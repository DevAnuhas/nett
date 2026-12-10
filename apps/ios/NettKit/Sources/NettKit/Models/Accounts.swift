import Foundation

// Accounts / places, people and institutions: packages/server/src/contracts.ts and the app-only
// shapes of docs/ios/ARCHITECTURE.md §4.3. Field names and JSON keys are identical.

/// `{ id, name }`: a place, category, income source or person named in a response.
public struct NamedRef: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String

  public init(id: String, name: String) {
    self.id = id
    self.name = name
  }
}

/// A place with its balances (`AccountSummary`).
public struct AccountSummary: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var kind: AccountKind
  public var name: String
  public var currency: String?
  public var bankCode: String?
  public var numberMasked: String?
  public var systemRole: SystemRole?
  public var isSpendable: Bool
  public var icon: String?
  public var archived: Bool
  /// Sum of all non-void lines, per currency (usually one).
  public var balances: [Money]
  /// Statement-backed places only.
  public var verification: AccountVerification?
  /// Cash places: date of the latest cash count (owner time zone). Null when never counted.
  public var lastCountedOn: String?
  /// Investment places: as-of date of the value shown.
  public var valueAsOf: String?

  public init(
    id: String, kind: AccountKind, name: String, currency: String?, bankCode: String? = nil,
    numberMasked: String? = nil, systemRole: SystemRole? = nil, isSpendable: Bool, icon: String? = nil,
    archived: Bool = false, balances: [Money], verification: AccountVerification? = nil,
    lastCountedOn: String? = nil, valueAsOf: String? = nil
  ) {
    self.id = id
    self.kind = kind
    self.name = name
    self.currency = currency
    self.bankCode = bankCode
    self.numberMasked = numberMasked
    self.systemRole = systemRole
    self.isSpendable = isSpendable
    self.icon = icon
    self.archived = archived
    self.balances = balances
    self.verification = verification
    self.lastCountedOn = lastCountedOn
    self.valueAsOf = valueAsOf
  }
}

/// How far a statement-backed place is verified (`AccountVerification`).
public struct AccountVerification: Codable, Hashable, Sendable {
  /// "Verified to the cent up to <verifiedAsOf>". Null = never reconciled.
  public var verifiedAsOf: String?
  public var verifiedBalance: Money?
  /// Lines after the checkpoint (estimated).
  public var pendingCount: Int
  /// "estimated since <estimatedSince>".
  public var estimatedSince: String?
  /// False: the place is known only from SMS and `balances` is movement since `estimatedSince`.
  public var balanceKnown: Bool

  public init(
    verifiedAsOf: String?, verifiedBalance: Money?, pendingCount: Int, estimatedSince: String?,
    balanceKnown: Bool
  ) {
    self.verifiedAsOf = verifiedAsOf
    self.verifiedBalance = verifiedBalance
    self.pendingCount = pendingCount
    self.estimatedSince = estimatedSince
    self.balanceKnown = balanceKnown
  }
}

/// `{ kind, value }`: how SMS and statements name an account (`POST /v1/accounts/:id/aliases`).
public struct AccountAliasInput: Codable, Hashable, Sendable {
  public var kind: AliasKind
  public var value: String

  public init(kind: AliasKind, value: String) {
    self.kind = kind
    self.value = value
  }
}

/// `POST /v1/accounts` (`CreateAccountInput`). `kind` is any kind but `equity` and `clearing`.
public struct CreateAccountInput: Codable, Hashable, Sendable {
  public var kind: AccountKind
  public var name: String
  /// Required for bank, credit_card, cash, wallet and investment.
  public var currency: String?
  /// bank / credit_card: a bank's code; wallet: a provider's code (`InstitutionView.code`).
  public var bankCode: String?
  public var numberMasked: String?
  public var isSpendable: Bool?
  public var icon: String?
  public var aliases: [AccountAliasInput]?
  /// Optional estimated starting balance (bank, cash, wallet). Replaced by the first statement.
  public var startingBalanceMinor: Int64?

  public init(
    kind: AccountKind, name: String, currency: String? = nil, bankCode: String? = nil,
    numberMasked: String? = nil, isSpendable: Bool? = nil, icon: String? = nil,
    aliases: [AccountAliasInput]? = nil, startingBalanceMinor: Int64? = nil
  ) {
    self.kind = kind
    self.name = name
    self.currency = currency
    self.bankCode = bankCode
    self.numberMasked = numberMasked
    self.isSpendable = isSpendable
    self.icon = icon
    self.aliases = aliases
    self.startingBalanceMinor = startingBalanceMinor
  }
}

/// `PATCH /v1/accounts/:id`: `Partial<{ name, icon, isSpendable, numberMasked, bankCode }>`.
/// A nil field is left as it is.
public struct UpdateAccountInput: Codable, Hashable, Sendable {
  public var name: String?
  public var icon: String?
  public var isSpendable: Bool?
  public var numberMasked: String?
  public var bankCode: String?

  public init(
    name: String? = nil, icon: String? = nil, isSpendable: Bool? = nil, numberMasked: String? = nil,
    bankCode: String? = nil
  ) {
    self.name = name
    self.icon = icon
    self.isSpendable = isSpendable
    self.numberMasked = numberMasked
    self.bankCode = bankCode
  }
}

/// A person and what they owe (`PersonBalance`).
public struct PersonBalance: Codable, Hashable, Sendable, Identifiable {
  public var personId: String
  public var name: String
  /// + they owe me, − I owe them. Per currency.
  public var balances: [Money]
  /// Date of the latest activity (YYYY-MM-DD).
  public var lastActivity: String?

  public var id: String { personId }

  public init(personId: String, name: String, balances: [Money], lastActivity: String?) {
    self.personId = personId
    self.name = name
    self.balances = balances
    self.lastActivity = lastActivity
  }
}

/// A category, income source or person in `AccountsView` (§4.3 `NamedPlace`): `NamedRef` plus the
/// place's `SystemRole`, nil for one the owner made. Pickers offer them through
/// `AccountsView.pickerLists`, which leaves out the places that answer nothing.
public struct NamedPlace: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var systemRole: SystemRole?

  public init(id: String, name: String, systemRole: SystemRole? = nil) {
    self.id = id
    self.name = name
    self.systemRole = systemRole
  }

  /// The id and name, for places that only need those.
  public var ref: NamedRef { NamedRef(id: id, name: name) }
}

/// `GET /v1/accounts` (§4.3: MCP `get_balances` plus `systemRole` on the named lists).
public struct AccountsView: Codable, Hashable, Sendable {
  public var accounts: [AccountSummary]
  public var categories: [NamedPlace]
  public var incomeSources: [NamedPlace]
  public var people: [NamedPlace]

  public init(
    accounts: [AccountSummary], categories: [NamedPlace], incomeSources: [NamedPlace], people: [NamedPlace]
  ) {
    self.accounts = accounts
    self.categories = categories
    self.incomeSources = incomeSources
    self.people = people
  }
}

/// `GET /v1/accounts/:id` (§4.3).
public struct AccountDetail: Codable, Hashable, Sendable {
  public var account: AccountSummary
  public var recent: Page<TransactionListItem>

  public init(account: AccountSummary, recent: Page<TransactionListItem>) {
    self.account = account
    self.recent = recent
  }
}

/// A bank or wallet a place can belong to (§4.3; `packages/core/src/institutions.ts`).
public struct InstitutionView: Codable, Hashable, Sendable, Identifiable {
  /// Stable id stored as `AccountSummary.bankCode`.
  public var code: String
  public var name: String
  public var shortCode: String
  public var kind: InstitutionKind
  /// Extra filter terms for the picker.
  public var aliases: [String]
  /// File name on the web; the app bundles the same logo as `Institutions/<code>`. Null = monogram.
  public var logo: String?
  /// Retired (owner, 9 Dec 2026: every bank, card and wallet gets manual entry, SMS and statement
  /// import alike, so no screen shows a support level). The server still sends it for installed
  /// builds and will drop it; the app reads nothing from it and decodes without it.
  public var support: InstitutionSupport?

  public var id: String { code }

  public init(
    code: String, name: String, shortCode: String, kind: InstitutionKind, aliases: [String], logo: String?,
    support: InstitutionSupport? = nil
  ) {
    self.code = code
    self.name = name
    self.shortCode = shortCode
    self.kind = kind
    self.aliases = aliases
    self.logo = logo
    self.support = support
  }

  /// The bundled image name (`Image(institution.logoAssetName)`), or nil for a monogram tile.
  public var logoAssetName: String? { logo == nil ? nil : "Institutions/\(code)" }
}
