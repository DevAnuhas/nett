import Foundation

/// What every category, income-source, person and money-place picker offers, from
/// `GET /v1/accounts`: the web's `toPickerData` (apps/web/src/lib/data/picker.ts). Places whose
/// purpose is "we don't know yet" (`uncategorised`, `unidentified`, `cash_untracked`) are left
/// out, because filing something under them answers nothing; `bank_fees`, `tax`, `interest` and
/// `other_income` are real answers and stay. Archived money places are left out too. Each list is
/// sorted by name, ignoring case and accents. Used by Questions ("Something else"), Add, Receipt,
/// Change category, Plan (caps and shared bills) and settling up.
public struct PickerLists: Hashable, Sendable {
  public var categories: [NamedRef]
  public var incomeSources: [NamedRef]
  public var people: [NamedRef]
  /// Own money places (bank, card, cash, wallet, investment).
  public var accounts: [AccountSummary]

  /// The web's `NOT_AN_ANSWER`.
  public static let notAnAnswer: Set<SystemRole> = [.uncategorised, .unidentified, .cashUntracked]
  public static let moneyKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment]

  /// False for a place nett made to mean "not known yet".
  public static func isAnswer(_ role: SystemRole?) -> Bool {
    role.map { !notAnAnswer.contains($0) } ?? true
  }

  public init(_ view: AccountsView) {
    categories = Self.answers(view.categories)
    incomeSources = Self.answers(view.incomeSources)
    people = Self.answers(view.people)
    accounts = Self.moneyPlaces(view.accounts)
  }

  /// Money places a picker offers (settling up, "Paid with", transfers).
  public static func moneyPlaces(_ accounts: [AccountSummary]) -> [AccountSummary] {
    byName(accounts.filter { !$0.archived && moneyKinds.contains($0.kind) && isAnswer($0.systemRole) }, \.name)
  }

  private static func answers(_ places: [NamedPlace]) -> [NamedRef] {
    byName(places.filter { isAnswer($0.systemRole) }.map(\.ref), \.name)
  }

  /// Sorted by name, case and accents ignored (the web's `localeCompare(…, { sensitivity: 'base' })`).
  public static func byName<T>(_ items: [T], _ name: KeyPath<T, String>) -> [T] {
    items.sorted {
      $0[keyPath: name].compare($1[keyPath: name], options: [.caseInsensitive, .diacriticInsensitive])
        == .orderedAscending
    }
  }
}
