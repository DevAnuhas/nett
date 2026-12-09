import Foundation

/// The "Add account" form: a bank account or credit card matched to SMS by card ending and to
/// statements by number, or a wallet in rupees or dollars. A port of the web's
/// `lib/onboarding/account-input.ts` (refusals, word for word) and `createAccountAction`'s
/// `createInput` (what the server gets).
public struct AddAccountForm: Hashable, Sendable {
  public enum Kind: String, CaseIterable, Hashable, Sendable, Identifiable {
    case bank, creditCard, wallet

    public var id: String { rawValue }

    /// The kind picker's words (web `KINDS`).
    public var label: String {
      switch self {
      case .bank: "Bank account"
      case .creditCard: "Credit card"
      case .wallet: "Wallet"
      }
    }

    public var accountKind: AccountKind {
      switch self {
      case .bank: .bank
      case .creditCard: .creditCard
      case .wallet: .wallet
      }
    }

    /// Which institutions the picker lists.
    public var institutionKind: InstitutionKind { self == .wallet ? .wallet : .bank }

    /// The name field's placeholder (web `NAME_PLACEHOLDER`).
    public var namePlaceholder: String {
      switch self {
      case .bank: "Everyday account"
      case .creditCard: "Credit card"
      case .wallet: "PayPal"
      }
    }

    /// The starting balance row's title: a card's balance is what is owed.
    public var balanceTitle: String { self == .creditCard ? "Owed today" : "Starting balance" }

    /// The starting balance's hint (web `BALANCE_HINT`).
    public var balanceHint: String {
      switch self {
      case .bank: "Optional. What the account holds today; your first statement sets it to the cent."
      case .creditCard: "Optional. What you owe on the card today; your first statement sets it to the cent."
      case .wallet: "Optional. What the wallet holds today."
      }
    }
  }

  /// What a wallet can hold today: rupees, or dollars (PayPal).
  public static let walletCurrencies = ["LKR", "USD"]
  /// Bank accounts and cards are in rupees (web).
  public static let accountCurrency = "LKR"
  /// The longest name the web accepts for a new place.
  public static let maxNameLength = 60

  public private(set) var kind: Kind
  /// The chosen institution's code; nil until one is chosen (there is no default bank, D-050).
  public var bankCode: String?
  public var name: String
  public private(set) var walletCurrency: String
  /// The 4 digits bank SMS show.
  public var cardLast4: String
  /// From a statement; matches statement files.
  public var accountNumber: String
  /// Optional; in `currency`.
  public private(set) var startingBalance: AmountInput

  public init(kind: Kind = .bank) {
    self.kind = kind
    bankCode = nil
    name = ""
    walletCurrency = "LKR"
    cardLast4 = ""
    accountNumber = ""
    startingBalance = AmountInput(currency: Self.accountCurrency)
  }

  /// The place's currency: the wallet's choice, else rupees.
  public var currency: String { kind == .wallet ? walletCurrency : Self.accountCurrency }

  /// Changes the kind. A bank chosen for an account is not carried over to a wallet (and back);
  /// the starting balance is cleared when the currency changes, never re-read in another currency.
  public mutating func setKind(_ newKind: Kind) {
    guard newKind != kind else { return }
    if newKind.institutionKind != kind.institutionKind { bankCode = nil }
    kind = newKind
    resetBalanceIfCurrencyChanged()
  }

  /// Wallets only: `LKR` or `USD`.
  public mutating func setWalletCurrency(_ code: String) {
    guard Self.walletCurrencies.contains(code) else { return }
    walletCurrency = code
    resetBalanceIfCurrencyChanged()
  }

  /// Replaces the starting balance (from the keypad); refused in another currency.
  public mutating func setStartingBalance(_ input: AmountInput) {
    guard input.currency == currency else { return }
    startingBalance = input
  }

  private mutating func resetBalanceIfCurrencyChanged() {
    if startingBalance.currency != currency { startingBalance = AmountInput(currency: currency) }
  }

  /// The primary button names the outcome: `Add ComBank debit`, or `Add account` before a name.
  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? "Add account" : "Add \(trimmed)"
  }

  /// The input for `createAccount`, or the first problem in the web's words.
  public func validate() -> Result<CreateAccountInput, PlacesProblem> {
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedName.isEmpty { return .failure(PlacesProblem("Give the account a name.")) }
    if trimmedName.count > Self.maxNameLength {
      return .failure(PlacesProblem("Keep the name to \(Self.maxNameLength) characters or fewer."))
    }
    let startingMinor: Int64? = startingBalance.isEmpty || startingBalance.minor == 0 ? nil : startingBalance.minor
    guard let bankCode, !bankCode.isEmpty else {
      return .failure(PlacesProblem(kind == .wallet ? "Choose the wallet." : "Choose the bank."))
    }
    if kind == .wallet {
      return .success(
        CreateAccountInput(
          kind: .wallet, name: trimmedName, currency: walletCurrency, bankCode: bankCode,
          startingBalanceMinor: startingMinor))
    }
    let card = Self.digits(cardLast4)
    let number = Self.digits(accountNumber)
    if card.isEmpty, number.isEmpty {
      return .failure(
        PlacesProblem("Add the card ending or the account number, so SMS and statements can be matched to it."))
    }
    if !card.isEmpty, !Self.isDigits(card, count: 4...4) {
      return .failure(PlacesProblem("Card ending is the last 4 digits on the card."))
    }
    if !number.isEmpty, !Self.isDigits(number, count: 6...20) {
      return .failure(PlacesProblem("Account number is 6 to 20 digits."))
    }
    var aliases: [AccountAliasInput] = []
    if !card.isEmpty { aliases.append(AccountAliasInput(kind: .cardLast4, value: card)) }
    if !number.isEmpty {
      aliases.append(AccountAliasInput(kind: .accountNumber, value: number))
      aliases.append(AccountAliasInput(kind: .accountSuffix, value: String(number.suffix(4))))
    }
    let shown = number.isEmpty ? card : number
    return .success(
      CreateAccountInput(
        kind: kind.accountKind, name: trimmedName, currency: Self.accountCurrency, bankCode: bankCode,
        numberMasked: "••\(shown.suffix(4))", aliases: aliases,
        // A card's starting balance is what is owed: typed positive, stored negative.
        startingBalanceMinor: startingMinor.map { kind == .creditCard ? -$0 : $0 }))
  }

  /// People paste account numbers with spaces or dashes.
  static func digits(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines).filter { $0 != " " && $0 != "-" }
  }

  static func isDigits(_ text: String, count: ClosedRange<Int>) -> Bool {
    count.contains(text.count) && text.allSatisfy { $0.isASCII && $0.isNumber }
  }
}

/// Adding a routing alias to a place: how SMS and statements name it. Which kinds a place may
/// carry, and the refusals, follow the server's `planning/aliases.ts` word for word.
public struct AliasForm: Hashable, Sendable {
  public var kind: AliasKind
  public var value: String

  public init(kind: AliasKind, value: String = "") {
    self.kind = kind
    self.value = value
  }

  /// The alias kinds a place of this kind may carry (server `ALLOWED`), most useful first.
  public static func kinds(for placeKind: AccountKind) -> [AliasKind] {
    switch placeKind {
    case .bank, .creditCard: [.cardLast4, .accountSuffix, .accountNumber, .payeePattern]
    case .person, .wallet, .investment: [.payeePattern]
    default: []
    }
  }

  /// The field's label.
  public static func label(_ kind: AliasKind) -> String {
    switch kind {
    case .cardLast4: "Card ending"
    case .accountSuffix: "Account ending"
    case .accountNumber: "Account number"
    case .payeePattern: "Bank description contains"
    }
  }

  /// The field's placeholder beside its label (UX audit, 9 Dec 2026: the label was only a section header,
  /// and the field showed it again as its placeholder). Proposed.
  public static func prompt(_ kind: AliasKind) -> String {
    switch kind {
    case .cardLast4: "4 digits"
    case .accountSuffix: "3 to 6 digits"
    case .accountNumber: "6 to 20 characters"
    case .payeePattern: "K PERERA"
    }
  }

  /// What to type, under the field.
  public static func hint(_ kind: AliasKind) -> String {
    switch kind {
    case .cardLast4: "The 4 digits bank SMS show."
    case .accountSuffix: "The 3 to 6 digits the SMS shows, like 0001."
    case .accountNumber: "From a statement. Matches statement files."
    case .payeePattern: "How the name appears on statements, like K PERERA."
    }
  }

  /// What was added, in words: `card ending 1234` (never a full account number; server
  /// `describeAlias`).
  public static func describe(_ alias: AccountAliasInput) -> String {
    switch alias.kind {
    case .cardLast4: "card ending \(alias.value)"
    case .accountSuffix: "account ending \(alias.value)"
    case .accountNumber: "account number ending \(alias.value.suffix(4))"
    case .payeePattern: "payee \"\(alias.value)\""
    }
  }

  /// The primary button: `Add card ending 1234`, or `Add alias` while the value is not valid.
  public var primaryLabel: String {
    guard case .success(let alias) = validate() else { return "Add alias" }
    let described = Self.describe(alias)
    return "Add \(described)"
  }

  /// The normalised alias, or the server's refusal (`normalizeAlias`).
  public func validate() -> Result<AccountAliasInput, PlacesProblem> {
    switch kind {
    case .cardLast4:
      let digits = value.filter { $0.isASCII && $0.isNumber }
      guard digits.count == 4 else {
        return .failure(PlacesProblem("A card alias is the last 4 digits of the card, e.g. 1234"))
      }
      return .success(AccountAliasInput(kind: kind, value: digits))
    case .accountSuffix:
      let digits = value.filter { $0.isASCII && $0.isNumber }
      guard (3...6).contains(digits.count) else {
        return .failure(PlacesProblem("An account suffix is the 3-6 digits the SMS shows, e.g. 0001"))
      }
      return .success(AccountAliasInput(kind: kind, value: digits))
    case .accountNumber:
      let compact = value.uppercased().filter { !$0.isWhitespace && $0 != "-" }
      guard (6...20).contains(compact.count), compact.allSatisfy({ $0.isASCII && ($0.isNumber || $0.isUppercase) })
      else { return .failure(PlacesProblem("An account number is 6-20 letters or digits")) }
      return .success(AccountAliasInput(kind: kind, value: compact))
    case .payeePattern:
      let pattern = PayeePattern.normalize(value)
      guard (2...80).contains(pattern.count) else {
        return .failure(PlacesProblem("A payee pattern is 2-80 characters of the statement description"))
      }
      return .success(AccountAliasInput(kind: kind, value: pattern))
    }
  }
}

/// Statement-description patterns as the server stores them (core `normalizePattern`).
public enum PayeePattern {
  /// Upper case, runs of white space as one space, trimmed.
  public static func normalize(_ text: String) -> String {
    text.uppercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }
}

/// Editing a money place: name, the number shown, spendable, and its bank or wallet
/// (`PATCH /v1/accounts/:id`). Only what changed is sent.
public struct AccountEditForm: Hashable, Sendable {
  public let original: AccountSummary
  public var name: String
  public var numberMasked: String
  public var isSpendable: Bool
  public var bankCode: String?

  public init(account: AccountSummary) {
    original = account
    name = account.name
    numberMasked = account.numberMasked ?? ""
    isSpendable = account.isSpendable
    bankCode = account.bankCode
  }

  /// Only bank accounts, cash and wallets count toward Safe to spend (server rule).
  public var canBeSpendable: Bool { [.bank, .cash, .wallet].contains(original.kind) }

  /// Which institutions the bank picker lists for this place; nil when it has none.
  public var institutionKind: InstitutionKind? {
    switch original.kind {
    case .bank, .creditCard: .bank
    case .wallet: .wallet
    default: nil
    }
  }

  /// Bank accounts and cards show a number; wallets, cash and investments don't.
  public var hasNumber: Bool { [.bank, .creditCard].contains(original.kind) }

  /// The changes to send; nil when nothing changed; or the problem (server limits).
  public func validate() -> Result<UpdateAccountInput?, PlacesProblem> {
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedName.isEmpty { return .failure(PlacesProblem("Give the account a name.")) }
    if trimmedName.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let number = numberMasked.trimmingCharacters(in: .whitespacesAndNewlines)
    if number.count > 40 { return .failure(PlacesProblem("Keep the number to 40 characters or fewer.")) }
    if number.isEmpty, !(original.numberMasked ?? "").isEmpty {
      return .failure(PlacesProblem("The number can be changed but not removed."))
    }
    if institutionKind != nil, bankCode == nil, original.bankCode != nil {
      return .failure(PlacesProblem("Choose the bank or wallet."))
    }
    var patch = UpdateAccountInput()
    if trimmedName != original.name { patch.name = trimmedName }
    if !number.isEmpty, number != (original.numberMasked ?? "") { patch.numberMasked = number }
    if canBeSpendable, isSpendable != original.isSpendable { patch.isSpendable = isSpendable }
    if institutionKind != nil, let bankCode, bankCode != original.bankCode { patch.bankCode = bankCode }
    return .success(patch == UpdateAccountInput() ? nil : patch)
  }
}
