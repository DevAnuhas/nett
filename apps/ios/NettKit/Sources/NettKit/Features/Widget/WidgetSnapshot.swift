import Foundation

/// What the Safe to spend widget shows, written by the app after every Home load into the App
/// Group (`snapshot-v1.json`) and read by the widget extension, which never calls the network
/// (docs/ios/ARCHITECTURE.md §6, I-008).
public struct WidgetSnapshot: Codable, Sendable, Equatable {
  public static let currentVersion = 1

  public var version: Int
  public var updatedAt: Date
  /// `SafeToSpend.today`.
  public var safeToday: Money
  public var overBy: Money?
  /// Days left in the cycle, today included; nil without a cycle.
  public var daysLeft: Int?
  /// No payday seen yet: the figure is shared over 30 days.
  public var provisional: Bool
  /// Groups + singles (as the tab badge counts them).
  public var openQuestions: Int
  /// The cash wallet's last count (`YYYY-MM-DD`), for the Count cash widget.
  public var cashLastCountedOn: String?
  /// Additive to §6 (proposed): false when there is neither a cycle nor one known balance, so the
  /// widget says "Add an account" instead of a loud Rs 0.00 (the web's UX review S8). Files
  /// written without it read as true.
  public var hasBasis: Bool

  public init(
    updatedAt: Date, safeToday: Money, overBy: Money?, daysLeft: Int?, provisional: Bool, openQuestions: Int,
    cashLastCountedOn: String?, hasBasis: Bool = true
  ) {
    version = Self.currentVersion
    self.updatedAt = updatedAt
    self.safeToday = safeToday
    self.overBy = overBy
    self.daysLeft = daysLeft
    self.provisional = provisional
    self.openQuestions = openQuestions
    self.cashLastCountedOn = cashLastCountedOn
    self.hasBasis = hasBasis
  }

  /// The snapshot of a Home read.
  public init(home: HomeView, openQuestions: Int, updatedAt: Date) {
    let safe = home.safeToSpend
    self.init(
      updatedAt: updatedAt, safeToday: safe.today, overBy: safe.overBy, daysLeft: safe.cycle?.daysLeft,
      provisional: safe.provisional, openQuestions: openQuestions,
      cashLastCountedOn: Self.cashWallet(home.accounts)?.lastCountedOn,
      hasBasis: HeroText.hasBasis(safe, accounts: home.accounts))
  }

  /// The built-in cash wallet, else the first cash place.
  static func cashWallet(_ accounts: [AccountSummary]) -> AccountSummary? {
    let cash = accounts.filter { $0.kind == .cash && !$0.archived }
    return cash.first { $0.systemRole == .cashWallet } ?? cash.first
  }

  private enum CodingKeys: String, CodingKey {
    case version, updatedAt, safeToday, overBy, daysLeft, provisional, openQuestions, cashLastCountedOn, hasBasis
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    version = try container.decode(Int.self, forKey: .version)
    updatedAt = try container.decode(Date.self, forKey: .updatedAt)
    safeToday = try container.decode(Money.self, forKey: .safeToday)
    overBy = try container.decodeIfPresent(Money.self, forKey: .overBy)
    daysLeft = try container.decodeIfPresent(Int.self, forKey: .daysLeft)
    provisional = try container.decode(Bool.self, forKey: .provisional)
    openQuestions = try container.decode(Int.self, forKey: .openQuestions)
    cashLastCountedOn = try container.decodeIfPresent(String.self, forKey: .cashLastCountedOn)
    hasBasis = try container.decodeIfPresent(Bool.self, forKey: .hasBasis) ?? true
  }
}

/// Writes and deletes the snapshot, then asks WidgetKit to redraw (the app passes
/// `WidgetCenter.shared.reloadAllTimelines`; NettKit does not link WidgetKit). Without an App
/// Group container (previews, a signing problem) it does nothing.
public struct WidgetSnapshotWriter: Sendable {
  public let store: SharedFileStore<WidgetSnapshot>?
  private let reload: @Sendable () -> Void

  public init(directory: URL?, reload: @escaping @Sendable () -> Void) {
    store = directory.map { SharedFileStore(directory: $0, fileName: SharedFileName.snapshot) }
    self.reload = reload
  }

  /// Writes the snapshot and reloads the widgets.
  public func save(_ snapshot: WidgetSnapshot) throws {
    guard let store else { return }
    try store.write(snapshot)
    reload()
  }

  /// Sign-out: the widget must not keep showing the last figure.
  public func delete() throws {
    guard let store else { return }
    try store.delete()
    reload()
  }

  /// What the widget would read (tests and the widget's own reader).
  public func read() -> WidgetSnapshot? { store?.read() }
}
