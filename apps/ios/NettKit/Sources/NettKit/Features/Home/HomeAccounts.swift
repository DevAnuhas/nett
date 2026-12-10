import Foundation

// Home's accounts, as the web shows them (apps/web/src/lib/home/account-groups.ts, investments.ts,
// lib/format/freshness.ts, verification.ts, account.ts, components/nett/place-figure.tsx). Pure.

/// How fresh a place's figure is (D-040): one chip style for every kind of date.
public struct FreshnessChip: Hashable, Sendable {
  public enum Kind: String, Hashable, Sendable {
    /// Verified to the cent by a statement, or counted (cash), within 7 days.
    case verified
    /// Lines after the last statement: "Estimated since 2 Dec".
    case estimated
    /// A balance no statement has reconciled (a typed starting balance): "No statement yet". Not
    /// shown when the balance is unknown: the figure slot's "Balance unknown" already says it.
    case unverified
    /// Any date more than 7 days back: amber with a clock. Old, not wrong.
    case stale
    /// A price or valuation date, or a deposit's terms: quiet.
    case neutral
  }

  public var kind: Kind
  public var label: String

  public init(_ kind: Kind, _ label: String) {
    self.kind = kind
    self.label = label
  }
}

/// What a row shows as its figure.
public enum PlaceFigure: Hashable, Sendable {
  /// A real balance (per currency). `estimated` when lines are pending or it was never reconciled.
  case balance([Money], estimated: Bool)
  /// Known only from SMS: movement since tracking began, never posing as a balance. `since` is
  /// "since 3 Nov".
  case movement([Money], since: String)
  /// Known only from SMS and nothing has moved yet.
  case nothingTracked
}

extension PlaceFigure {
  /// The figure slot of a place whose balance no statement anchors (owner and web owner, 9 Dec 2026).
  /// Its movement goes on a muted line of its own under the name ("−Rs 17,287.80 since 4 Dec"), so
  /// it never reads as a negative balance.
  public static let unknownBalanceLabel = "Balance unknown"
  /// The line under the name when nothing has moved since tracking began.
  public static let nothingTrackedLabel = "Nothing tracked yet"

  /// The balances the figure slot shows; nil when the balance is unknown (`unknownBalanceLabel`).
  public var knownBalances: [Money]? {
    switch self {
    case .balance(let balances, _): balances
    case .movement, .nothingTracked: nil
    }
  }

  public var isBalanceKnown: Bool { knownBalances != nil }

  /// What VoiceOver reads for the figure: "142,500 rupees and 50 cents, estimated", "Balance
  /// unknown, minus 4,520 rupees since 13 Nov", "Balance unknown, nothing tracked yet".
  public var spoken: String {
    switch self {
    case .balance(let balances, let estimated):
      let amounts = balances.map(\.spokenDescription).joined(separator: ", ")
      return estimated ? "\(amounts), estimated" : amounts
    case .movement(let movements, let since) where !movements.isEmpty:
      let amounts = movements.map { MoneyFormatter.spokenDescription($0, sign: .always) }.joined(separator: ", ")
      return "\(Self.unknownBalanceLabel), \(amounts) \(since)"
    case .movement, .nothingTracked:
      return "\(Self.unknownBalanceLabel), \(Self.nothingTrackedLabel.lowercased())"
    }
  }
}

/// What Home shows for an investment place (D-038): its holdings' value, not the ledger cost.
public struct InvestmentSummary: Hashable, Sendable {
  public var value: [Money]
  /// The kind that dates the value: an MMF's price if there is one, else an asset's valuation.
  public var holdingKind: HoldingKind
  /// "Money market fund", "Fixed deposit", "Asset", or "Holdings" when mixed.
  public var label: String
  /// The earliest maturity among the place's fixed deposits.
  public var maturesOn: String?

  /// One summary per investment place id.
  public static func byPlace(_ holdings: [HoldingView]) -> [String: InvestmentSummary] {
    let grouped = Dictionary(grouping: holdings, by: \.accountId)
    return grouped.mapValues { list in
      let kinds = Set(list.map(\.kind))
      let dating: [HoldingKind] = [.mmf, .manualAsset, .fixedDeposit]
      let kind = dating.first { kinds.contains($0) } ?? .manualAsset
      let maturities = list.filter { $0.kind == .fixedDeposit }.compactMap(\.maturityDate).sorted()
      return InvestmentSummary(
        value: HomeAccounts.sumByCurrency(list.map(\.value)), holdingKind: kind,
        label: kinds.count > 1 ? "Holdings" : label(for: kind), maturesOn: maturities.first)
    }
  }

  static func label(for kind: HoldingKind) -> String {
    switch kind {
    case .mmf: "Money market fund"
    case .fixedDeposit: "Fixed deposit"
    case .manualAsset, .unknown: "Asset"
    }
  }
}

/// One row of Home's account list.
public struct HomeAccountRow: Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  /// What kind of place it is: the cash wallet draws its own icon.
  public var kind: AccountKind
  public var bankCode: String?
  /// "Bank account ••0001", "Card", "Money market fund"; nil when it would repeat the name.
  public var detail: String?
  public var figure: PlaceFigure
  public var chips: [FreshnessChip]
  /// Known only from SMS: the row carries its own small "Import a statement" action.
  public var offersImport: Bool

  /// The row's own action when `offersImport` (proposed, 9 Dec 2026): it opens the importer, as the
  /// separate "Import a statement to see the balance" row did.
  public static let importLabel = "Import a statement"

  /// What VoiceOver reads after the name: the figure, what kind of place it is, and its chips.
  public var spokenValue: String {
    ([figure.spoken, detail].compactMap(\.self) + chips.map(\.label)).joined(separator: ", ")
  }
}

/// Everyday money or Savings & investments, with a quiet total.
public struct HomeAccountGroup: Hashable, Sendable, Identifiable {
  public enum Key: String, Hashable, Sendable {
    case everyday, savings
  }

  public var key: Key
  public var title: String
  public var rows: [HomeAccountRow]
  /// Per currency, in currency order; adds up exactly what the rows show. Cards count as what they
  /// owe (their balance is negative). Places whose balance is unknown are left out.
  public var totals: [Money]
  /// How many places the totals leave out (their balance is unknown).
  public var leftOut: Int

  public var id: Key { key }

  /// What the total leaves out, said in the header under it (owner, 9 Dec 2026: no footnote):
  /// "1 account not counted", "2 accounts not counted". Nil when every place is counted. Wording
  /// proposed; the owner confirms it.
  public var notCountedText: String? {
    switch leftOut {
    case ...0: nil
    case 1: "1 account not counted"
    default: "\(leftOut) accounts not counted"
    }
  }
}

public enum HomeAccounts {
  static let everydayKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet]
  static let savingsKinds: Set<AccountKind> = [.investment]

  /// Everyday (bank, card, cash, wallet) and Savings & investments, in the server's order; empty
  /// groups are left out. An investment place shows its holdings' value when known (D-038), else
  /// its ledger figure (the web's fallback when holdings fail to load).
  public static func groups(
    _ accounts: [AccountSummary], investments: [String: InvestmentSummary], today: LocalDate
  ) -> [HomeAccountGroup] {
    let definitions: [(HomeAccountGroup.Key, String, Set<AccountKind>)] = [
      (.everyday, "Everyday", everydayKinds),
      (.savings, "Savings & investments", savingsKinds),
    ]
    let visible = accounts.filter { !$0.archived }
    return definitions.compactMap { key, title, kinds in
      let members = visible.filter { kinds.contains($0.kind) }
      guard !members.isEmpty else { return nil }
      let counted = members.filter(isBalanceKnown)
      let totals = sumByCurrency(counted.flatMap { shown($0, investments[$0.id]) })
      return HomeAccountGroup(
        key: key, title: title, rows: members.map { row($0, investment: investments[$0.id], today: today) },
        totals: totals, leftOut: members.count - counted.count)
    }
  }

  public static func row(_ account: AccountSummary, investment: InvestmentSummary?, today: LocalDate)
    -> HomeAccountRow
  {
    let detail = investment?.label ?? kindDetail(account)
    return HomeAccountRow(
      id: account.id, name: account.name, kind: account.kind, bankCode: account.bankCode,
      detail: detail.isEmpty || detail == account.name ? nil : detail,
      figure: figure(account, shown: shown(account, investment), today: today),
      chips: chips(account, investment: investment, today: today),
      offersImport: !isBalanceKnown(account))
  }

  /// A statement place says whether its balance is anchored (the server's balanceKnown); cash,
  /// wallets and investments are what you count or value.
  public static func isBalanceKnown(_ account: AccountSummary) -> Bool {
    account.verification?.balanceKnown ?? true
  }

  /// "Bank account ••0001", "Card ••4821", "Cash".
  public static func kindDetail(_ account: AccountSummary) -> String {
    let kind: String =
      switch account.kind {
      case .bank: "Bank account"
      case .creditCard: "Card"
      case .cash: "Cash"
      case .wallet: "Wallet"
      case .investment: "Investment"
      default: ""
      }
    guard let masked = account.numberMasked, !masked.isEmpty else { return kind }
    return "\(kind) \(masked)".trimmingCharacters(in: .whitespaces)
  }

  /// The figure a row shows: the investment's value, else the ledger balances.
  static func shown(_ account: AccountSummary, _ investment: InvestmentSummary?) -> [Money] {
    investment?.value ?? account.balances
  }

  static func figure(_ account: AccountSummary, shown: [Money], today: LocalDate) -> PlaceFigure {
    guard let verification = account.verification, !verification.balanceKnown else {
      let estimated = account.verification.map { $0.pendingCount > 0 || $0.verifiedAsOf == nil } ?? false
      return .balance(shown, estimated: estimated)
    }
    guard let since = verification.estimatedSince else { return .nothingTracked }
    return .movement(shown, since: "since \(DayText.shortDate(since, today: today))")
  }

  /// The freshness chips (D-040): statements for banks and cards, the last count for cash, the
  /// price or valuation date for holdings, a fixed deposit's terms. Amber after 7 days.
  public static func chips(_ account: AccountSummary, investment: InvestmentSummary?, today: LocalDate)
    -> [FreshnessChip]
  {
    if let verification = account.verification { return verificationChips(verification, today: today) }
    switch account.kind {
    case .cash:
      return account.lastCountedOn.map { [counted($0, today: today)] } ?? []
    case .investment:
      if investment?.holdingKind == .fixedDeposit { return accrued(investment?.maturesOn, today: today) }
      guard let asOf = account.valueAsOf else { return [] }
      let what = investment?.holdingKind == .mmf ? "Price" : "Value"
      return [
        FreshnessChip(
          DayText.isStale(asOf, today: today) ? .stale : .neutral,
          "\(what) as of \(DayText.shortDate(asOf, today: today))")
      ]
    default:
      return []
    }
  }

  static func verificationChips(_ verification: AccountVerification, today: LocalDate) -> [FreshnessChip] {
    var chips: [FreshnessChip] = []
    // No "No statement yet" chip where the balance is unknown: the figure slot's "Balance unknown"
    // already says it, and the chip repeated it on every such place (owner, 9 Dec 2026).
    if let asOf = verification.verifiedAsOf {
      // An old statement still verifies the past, but the figure has drifted since: amber.
      chips.append(
        FreshnessChip(
          DayText.isStale(asOf, today: today) ? .stale : .verified,
          "Verified to \(DayText.shortDate(asOf, today: today))"))
    } else if verification.balanceKnown {
      chips.append(FreshnessChip(.unverified, "No statement yet"))
    }
    // Known only from SMS: the movement line says since when, so a second date would repeat it.
    if verification.pendingCount > 0, verification.balanceKnown {
      let count = verification.pendingCount
      chips.append(
        FreshnessChip(
          .estimated,
          verification.estimatedSince.map { "Estimated since \(DayText.shortDate($0, today: today))" }
            ?? "\(count) \(count == 1 ? "estimate" : "estimates")"))
    }
    return chips
  }

  static func counted(_ on: String, today: LocalDate) -> FreshnessChip {
    let days = DayText.daysBetween(on, today) ?? 0
    let label =
      days <= 0 ? "Counted today" : days == 1 ? "Counted yesterday" : "Counted \(days) days ago"
    // A count is an exact anchor, like a statement: the verified look until it is old.
    return FreshnessChip(DayText.isStale(on, today: today) ? .stale : .verified, label)
  }

  /// A fixed deposit's value follows from its own terms, never "as of" a quote.
  static func accrued(_ maturesOn: String?, today: LocalDate) -> [FreshnessChip] {
    var maturity = "Maturity date unavailable"
    if let maturesOn {
      let past = LocalDate(maturesOn).map { $0 < today } ?? false
      maturity = "\(past ? "Matured" : "Matures") \(DayText.shortDate(maturesOn, today: today))"
    }
    return [FreshnessChip(.neutral, "Accrued to today"), FreshnessChip(.neutral, maturity)]
  }

  /// Totals per currency, sorted by currency code (the web's `sumByCurrency`).
  static func sumByCurrency(_ amounts: [Money]) -> [Money] {
    var totals: [String: Int64] = [:]
    for money in amounts { totals[money.currency, default: 0] += money.minor }
    return totals.map { Money(minor: $0.value, currency: $0.key) }.sorted { $0.currency < $1.currency }
  }
}
