import Foundation

/// The screen the synthetic preview opens on (`--nett-tab-preview --nett-preview-open <name>`,
/// debug builds only). A phone cannot be tapped from the Mac: a screen is opened by name, then
/// captured, so a change to it is looked at on a device before it is called done.
public enum PreviewRoute {
  public static let flag = "--nett-preview-open"

  /// Screens that need nothing else to show (no file, no step that cannot be undone), and the
  /// sample cash wallet's own screen.
  public static let names: [String: AppRoute] = [
    "home": .home, "timeline": .timeline, "questions": .questions(focus: nil), "more": .more,
    "accounts": .accounts, "import": .importList, "spending": .spending, "people": .people, "plan": .plan,
    "rules": .rules, "settings": .settings, "ai-settings": .aiSettings, "memory": .memory,
    "notifications": .notifications, "devices": .devices, "passkeys": .passkeys, "agents": .agents,
    "activity-log": .activityLog, "track-from": .trackFrom, "add": .add,
    "cash-wallet": .account(id: SampleData.Ids.cash), "add-account": .addAccount,
  ]

  /// An account's Edit form, as the tour opens it: the account's screen, then its Edit sheet,
  /// scrolled to "Counts toward Safe to spend". `isSpendable` is saved to the account first, as the
  /// switch saves it, so the form opens on that state; nil keeps the sample's own.
  public struct AccountEdit: Sendable, Equatable {
    public let accountId: String
    public let isSpendable: Bool?
  }

  /// The switch that marks an account as spending money, on and off (owner, 10 Dec 2026: it needs
  /// screenshots of its own). ComBank debit counts in the sample data; "not counted" saves it off.
  public static let accountEdits: [String: AccountEdit] = [
    "account-edit-counted": AccountEdit(accountId: SampleData.Ids.comBank, isSpendable: nil),
    "account-edit-not-counted": AccountEdit(accountId: SampleData.Ids.comBank, isSpendable: false),
  ]

  /// A screen the tour opens scrolled to one part, so the evidence for a fix shows that part (owner,
  /// 10 Dec 2026: Plan's capture at the largest text stopped above the payday card): the screen's
  /// route, and the anchor of the row it scrolls to the top once it has loaded.
  public struct Reveal: Sendable, Equatable {
    public let route: AppRoute
    public let anchor: String
    /// Scrolled so the part's end shows just above the tab bar, not its start: a part taller than
    /// the screen at the largest text on a small phone is captured twice, from each end.
    public let showsEnd: Bool
  }

  /// Plan's This payday card: the savings sentence, Move and Skip.
  public static let planPaydayAnchor = "plan-this-payday"

  public static let reveals: [String: Reveal] = [
    "plan-payday": Reveal(route: .plan, anchor: planPaydayAnchor, showsEnd: false),
    "plan-payday-end": Reveal(route: .plan, anchor: planPaydayAnchor, showsEnd: true),
  ]

  /// Every name the preview opens: the screens, the account Edit forms, and the screens it opens
  /// scrolled to one part.
  public static var allNames: Set<String> { Set(names.keys).union(accountEdits.keys).union(reveals.keys) }

  /// The route named after the flag, if there is one. An account Edit form's route is its
  /// account's screen; the sheet opens on it (`accountEdit(arguments:)`).
  public static func route(arguments: [String]) -> AppRoute? {
    guard let name = name(in: arguments) else { return nil }
    if let edit = accountEdits[name] { return .account(id: edit.accountId) }
    if let reveal = reveals[name] { return reveal.route }
    return names[name]
  }

  /// The part of a screen the name after the flag scrolls to, if the name is one of those.
  public static func reveal(arguments: [String]) -> Reveal? {
    name(in: arguments).flatMap { reveals[$0] }
  }

  /// The account Edit form named after the flag, if the name is one.
  public static func accountEdit(arguments: [String]) -> AccountEdit? {
    name(in: arguments).flatMap { accountEdits[$0] }
  }

  /// How long the opened screen settles before the marker says it is ready: a pushed screen
  /// settles in a second; an Edit form also waits for its account, its sheet and its scroll, and a
  /// revealed part for its screen's read and its scroll.
  public static func settleTime(arguments: [String]) -> Duration {
    accountEdit(arguments: arguments) == nil && reveal(arguments: arguments) == nil ? .seconds(1) : .seconds(3)
  }

  private static func name(in arguments: [String]) -> String? {
    guard let flagIndex = arguments.firstIndex(of: flag), arguments.indices.contains(flagIndex + 1) else { return nil }
    return arguments[flagIndex + 1]
  }

  /// The file the preview writes once its screen is open and has settled, so the screen tour
  /// (scripts/ci/ios-screens.sh) captures that screen and never iOS's launch screen. The script
  /// finds it as `<the app's data container>/tmp/nett-preview-ready`: keep the two in step.
  public static let readyMarkerName = "nett-preview-ready"

  /// Where the marker goes: the app's temporary directory (`tmp/` in its data container).
  public static var readyMarkerURL: URL {
    FileManager.default.temporaryDirectory.appendingPathComponent(readyMarkerName, isDirectory: false)
  }
}
