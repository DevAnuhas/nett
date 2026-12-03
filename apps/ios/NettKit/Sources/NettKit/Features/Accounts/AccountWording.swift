import Foundation

/// Plain-language labels for places: ports of the web's `lib/format/account.ts`,
/// `lib/format/verification.ts`, `lib/format/freshness.ts` and `lib/home/investments.ts` (D-038,
/// D-040). Pure.
public enum AccountWording {
  /// `Bank account`, `Card`, `Cash`, `Wallet`, `Investment`; empty for other kinds (web `KIND_LABEL`).
  public static func kindLabel(_ kind: AccountKind) -> String {
    switch kind {
    case .bank: "Bank account"
    case .creditCard: "Card"
    case .cash: "Cash"
    case .wallet: "Wallet"
    case .investment: "Investment"
    default: ""
    }
  }

  /// `Bank account ••0001`, `Card ••4821`, `Cash` (web `accountDetail`).
  public static func detail(kind: AccountKind, numberMasked: String?) -> String {
    let label = kindLabel(kind)
    guard let number = numberMasked, !number.isEmpty else { return label }
    return "\(label) \(number)".trimmingCharacters(in: .whitespaces)
  }

  /// Whether the figure on a place is a real balance: statement places say so (`balanceKnown`);
  /// cash and wallets have no statements and are what you count.
  public static func balanceIsKnown(_ account: AccountSummary) -> Bool {
    account.verification?.balanceKnown ?? true
  }

  /// The balance still includes estimates: lines are pending, or the place was never reconciled.
  public static func balanceIsEstimated(_ account: AccountSummary) -> Bool {
    guard let verification = account.verification else { return false }
    return verification.pendingCount > 0 || verification.verifiedAsOf == nil
  }

  /// For a place known only from SMS: `since 3 Nov` beside the movement; nil when nothing moved yet.
  public static func movementSince(_ verification: AccountVerification, today: LocalDate) -> String? {
    verification.estimatedSince.map { "since \(PlacesFormat.shortDate($0, today: today))" }
  }

  /// What the detail screen says about how far the balance is verified, one line each.
  public static func verificationLines(_ verification: AccountVerification, today: LocalDate) -> [String] {
    var lines: [String] = []
    if let asOf = verification.verifiedAsOf {
      lines.append("Verified to the cent up to \(PlacesFormat.shortDate(asOf, today: today))")
    } else {
      lines.append("No statement yet")
    }
    guard verification.balanceKnown else {
      if let since = movementSince(verification, today: today) {
        lines.append("Known only from SMS: the figure is the movement \(since), not a balance.")
      } else {
        lines.append("Nothing tracked yet.")
      }
      return lines
    }
    if verification.pendingCount > 0 {
      let payments = PlacesFormat.count(verification.pendingCount, "payment", "payments")
      if let since = verification.estimatedSince {
        lines.append("Estimated since \(PlacesFormat.shortDate(since, today: today)): \(payments) not on a statement yet")
      } else {
        lines.append("\(payments) not on a statement yet")
      }
    }
    return lines
  }
}

/// One freshness chip (D-040): "Verified to 28 Nov", "Counted 3 days ago", "Price as of 20 Nov".
public struct PlaceFreshnessChip: Hashable, Sendable {
  public enum Kind: Hashable, Sendable {
    /// Verified to the cent, or counted, and not old.
    case verified
    /// Pending lines after the checkpoint.
    case estimated
    /// No statement yet.
    case unverified
    /// More than 7 days old: amber with a clock, never red.
    case stale
    /// A date that is not a verification (a price, a valuation, a maturity).
    case neutral
  }

  public let kind: Kind
  public let label: String

  public init(_ kind: Kind, _ label: String) {
    self.kind = kind
    self.label = label
  }
}

/// What a place's holdings are worth and what dates them (D-038; web `InvestmentView`).
public struct PlaceInvestment: Hashable, Sendable {
  /// Per currency, in currency order.
  public let value: [Money]
  /// The kind that dates the value: an MMF's price if there is one, else an asset's valuation.
  public let holdingKind: HoldingKind
  /// `Money market fund`, `Fixed deposit`, `Asset`, or `Holdings` when mixed.
  public let label: String
  /// The earliest maturity among the place's fixed deposits.
  public let maturesOn: String?

  /// One entry per investment place that has holdings (web `investmentViews`).
  public static func byPlace(_ holdings: [HoldingView]) -> [String: PlaceInvestment] {
    let datingOrder: [HoldingKind] = [.mmf, .manualAsset, .fixedDeposit]
    return Dictionary(grouping: holdings, by: \.accountId).mapValues { list in
      let kinds = Set(list.map(\.kind))
      let kind = datingOrder.first { kinds.contains($0) } ?? .manualAsset
      let maturities = list.filter { $0.kind == .fixedDeposit }.compactMap(\.maturityDate).sorted()
      return PlaceInvestment(
        value: PlaceMoney.sum(list.map(\.value)), holdingKind: kind,
        label: kinds.count > 1 ? "Holdings" : label(kind), maturesOn: maturities.first)
    }
  }

  static func label(_ kind: HoldingKind) -> String {
    switch kind {
    case .mmf: "Money market fund"
    case .fixedDeposit: "Fixed deposit"
    default: "Asset"
    }
  }
}

/// Freshness chips for a place (web `freshnessChips`, D-040).
public enum PlaceFreshness {
  public static func chips(
    for account: AccountSummary, investment: PlaceInvestment? = nil, today: LocalDate
  ) -> [PlaceFreshnessChip] {
    if let verification = account.verification { return verificationChips(verification, today: today) }
    switch account.kind {
    case .cash:
      return account.lastCountedOn.map { [counted($0, today: today)] } ?? []
    case .investment:
      if investment?.holdingKind == .fixedDeposit { return accrued(investment?.maturesOn, today: today) }
      guard let asOf = account.valueAsOf else { return [] }
      let what = investment?.holdingKind == .mmf ? "Price" : "Value"
      let kind: PlaceFreshnessChip.Kind = PlacesFormat.isStale(asOf, today: today) ? .stale : .neutral
      return [PlaceFreshnessChip(kind, "\(what) as of \(PlacesFormat.shortDate(asOf, today: today))")]
    default:
      return []
    }
  }

  /// "Verified to 30 Nov" (amber when old) or "No statement yet", then "Estimated since …" when
  /// lines are pending on a known balance (web `verificationChips`).
  public static func verificationChips(_ verification: AccountVerification, today: LocalDate) -> [PlaceFreshnessChip] {
    var chips: [PlaceFreshnessChip] = []
    if let asOf = verification.verifiedAsOf {
      let kind: PlaceFreshnessChip.Kind = PlacesFormat.isStale(asOf, today: today) ? .stale : .verified
      chips.append(PlaceFreshnessChip(kind, "Verified to \(PlacesFormat.shortDate(asOf, today: today))"))
    } else {
      chips.append(PlaceFreshnessChip(.unverified, "No statement yet"))
    }
    if verification.pendingCount > 0, verification.balanceKnown {
      if let since = verification.estimatedSince {
        chips.append(PlaceFreshnessChip(.estimated, "Estimated since \(PlacesFormat.shortDate(since, today: today))"))
      } else {
        let count = verification.pendingCount
        chips.append(PlaceFreshnessChip(.estimated, PlacesFormat.count(count, "estimate", "estimates")))
      }
    }
    return chips
  }

  static func counted(_ on: String, today: LocalDate) -> PlaceFreshnessChip {
    let days = LocalDate(on).map { $0.days(until: today) } ?? 0
    let label = days <= 0 ? "Counted today" : days == 1 ? "Counted yesterday" : "Counted \(days) days ago"
    return PlaceFreshnessChip(PlacesFormat.isStale(on, today: today) ? .stale : .verified, label)
  }

  static func accrued(_ maturesOn: String?, today: LocalDate) -> [PlaceFreshnessChip] {
    var maturity = "Maturity date unavailable"
    if let maturesOn, let date = LocalDate(maturesOn) {
      maturity = "\(date < today ? "Matured" : "Matures") \(PlacesFormat.shortDate(date, today: today))"
    }
    return [PlaceFreshnessChip(.neutral, "Accrued to today"), PlaceFreshnessChip(.neutral, maturity)]
  }
}

/// Sums of money per currency.
public enum PlaceMoney {
  /// One amount per currency, in currency order (web `sumByCurrency`).
  public static func sum(_ amounts: [Money]) -> [Money] {
    var totals: [String: Int64] = [:]
    for money in amounts { totals[money.currency, default: 0] += money.minor }
    return totals.map { Money(minor: $0.value, currency: $0.key) }.sorted { $0.currency < $1.currency }
  }

  /// Whole percent of `part` in `whole`, rounded down, 0 when either is not positive (web `percent`).
  public static func percent(_ part: Int64, of whole: Int64) -> Int {
    guard whole > 0, part > 0 else { return 0 }
    // floor(part × 100 / whole) without forming part × 100 (no overflow for any Int64).
    return Int(part / whole * 100 + part % whole * 100 / whole)
  }
}
