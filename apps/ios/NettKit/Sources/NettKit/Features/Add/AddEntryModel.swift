import Foundation
import Observation

/// The Spend and Money in forms of the Add sheet (docs/ios/ARCHITECTURE.md §10.2; docs/ARCHITECTURE.md
/// §5.3; the web's fast-add sheet does spends only):
///
/// - amount on the keypad (`AmountInput`, in the chosen place's currency), a description, the place
///   (Cash by default for a spend; a place must be picked for money in), a category or income
///   source ("Ask me later" by default: nett files it as Uncategorised and asks), the date (today
///   in the owner's time zone; never in the future), and optionally a person, an equal split with
///   them, and a project;
/// - one primary button naming the outcome ("Add Rs 850.00 spend");
/// - after saving, Undo voids the new transaction ("added by mistake").
@MainActor
@Observable
public final class AddEntryModel {
  public enum Phase: Equatable, Sendable {
    case loading
    case ready
    case failed(String)
  }

  /// What the pickers offer.
  public struct Options: Equatable, Sendable {
    public var places: [AccountSummary] = []
    public var categories: [NamedRef] = []
    public var incomeSources: [NamedRef] = []
    public var people: [NamedRef] = []
    public var projects: [NamedRef] = []
  }

  /// A saved entry, for the toast and Undo.
  public struct Added: Equatable, Sendable {
    public var transactionId: String
    /// "Added Rs 850.00, lunch".
    public var message: String
  }

  public static let maxDescriptionLength = 200
  /// Stored with the void when Undo takes an entry back ("Void: added by mistake").
  public static let undoReason = "added by mistake"

  public let direction: MoneyDirection
  public private(set) var phase: Phase = .loading
  public private(set) var options = Options()
  public private(set) var isSaving = false
  /// The save's failure, for an alert.
  public var saveError: String?

  public var amount: AmountInput
  public var description = ""
  /// The place the money left (spend) or arrived in (money in). Changing it moves the amount to
  /// that place's currency.
  public var accountId: String? {
    didSet { if accountId != oldValue { matchCurrency() } }
  }
  /// Spend: the category (nil = ask me later). With a split: the category of my share.
  public var categoryId: String?
  /// Money in: the income source (nil = ask me later).
  public var incomeSourceId: String?
  public var date: LocalDate
  /// Money to or from this person: a spend they owe you (or split with them), money in they paid
  /// back.
  public var personId: String?
  /// Spend with a person: split equally between you and them instead of them owing all of it.
  public var splitsWithPerson = false
  public var projectId: String?

  private let api: any NettAPI
  private let now: @Sendable () -> Date
  private var baseCurrency: String
  public private(set) var timeZone: TimeZone

  public init(direction: MoneyDirection, api: any NettAPI, now: @escaping @Sendable () -> Date = { Date() }) {
    self.direction = direction
    self.api = api
    self.now = now
    baseCurrency = "LKR"
    timeZone = .current
    amount = AmountInput(currency: "LKR")
    date = LocalDate(containing: now(), in: .current)
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }

  // MARK: - Loading

  /// Places, categories, people, the owner's currency and time zone, and active projects.
  public func load() async {
    phase = .loading
    async let profile = try? api.me()
    async let plan = try? api.plan()
    do {
      let accounts = try await api.accounts()
      if let profile = await profile {
        baseCurrency = profile.baseCurrency
        if let zone = TimeZone(identifier: profile.timeZone) { timeZone = zone }
      }
      let projects = (await plan)?.plan.projects.filter { $0.status == .active }.map { NamedRef(id: $0.id, name: $0.name) }
      options = Options(
        places: accounts.accounts.filter { Self.placeKinds(for: direction).contains($0.kind) && !$0.archived },
        categories: accounts.categories.map(\.ref), incomeSources: accounts.incomeSources.map(\.ref),
        people: accounts.people.map(\.ref),
        projects: projects ?? [])
      date = today
      if accountId == nil, direction == .out {
        accountId = options.places.first { $0.systemRole == .cashWallet }?.id
      }
      matchCurrency()
      phase = .ready
    } catch {
      // Cancelled: stays loading; the form loads again when it reappears.
      if let message = MoneyFeatures.message(error) { phase = .failed(message) }
    }
  }

  static func placeKinds(for direction: MoneyDirection) -> Set<AccountKind> {
    switch direction {
    case .out: [.cash, .bank, .creditCard, .wallet]
    case .in: [.bank, .cash, .wallet]
    }
  }

  /// The amount follows the place's currency; what was typed stays typed.
  private func matchCurrency() {
    amount = Self.moved(amount, to: options.places.first { $0.id == accountId }?.currency ?? baseCurrency)
  }

  /// The typed amount in another currency (the same digits; nothing when they don't fit it).
  static func moved(_ amount: AmountInput, to currency: String) -> AmountInput {
    guard currency != amount.currency else { return amount }
    var moved = AmountInput(currency: currency)
    if !amount.isEmpty, !moved.paste(amount.display) { moved = AmountInput(currency: currency) }
    return moved
  }

  // MARK: - Form state

  public var place: AccountSummary? { options.places.first { $0.id == accountId } }
  public var person: NamedRef? { options.people.first { $0.id == personId } }

  /// The category picker applies: a spend not owed in full by a person.
  public var asksCategory: Bool { direction == .out && (personId == nil || splitsWithPerson) }
  /// The income picker applies: money in not from a person.
  public var asksIncomeSource: Bool { direction == .in && personId == nil }

  /// Why the entry can't be saved yet, in words; nil when it can.
  public var problem: String? {
    if amount.minor <= 0 { return "Type an amount." }
    if accountId == nil {
      return direction == .in ? "Pick where the money went in." : "Pick where the money came from."
    }
    if direction == .out, personId != nil, splitsWithPerson, categoryId == nil {
      return "Pick a category for your share."
    }
    if trimmedDescription.count > Self.maxDescriptionLength {
      return "Keep the description under \(Self.maxDescriptionLength) characters."
    }
    if date > today { return "The date can't be in the future." }
    return nil
  }

  public var canSave: Bool { phase == .ready && problem == nil && !isSaving }

  /// The one primary button: "Add Rs 850.00 spend", "Add Rs 2,000.00 money in".
  public var primaryLabel: String {
    let noun = direction == .out ? "spend" : "money in"
    return amount.minor > 0 ? "Add \(MoneyFormatter.format(amount.money)) \(noun)" : "Add \(noun)"
  }

  private var trimmedDescription: String { description.trimmingCharacters(in: .whitespacesAndNewlines) }

  /// What is sent; nil while `problem` is set.
  public func input() -> AddTransactionInput? {
    guard problem == nil, let accountId else { return nil }
    var input = AddTransactionInput(
      amount: amount.money, direction: direction,
      description: trimmedDescription.isEmpty ? (direction == .out ? "Payment" : "Money in") : trimmedDescription,
      date: date.description, accountId: accountId, projectId: projectId, source: .manual)
    switch direction {
    case .out:
      if let personId, splitsWithPerson, let categoryId {
        input.split = Split(categoryId: categoryId, shares: [PersonShare(personId: personId, weight: 1)], myWeight: 1)
      } else if let personId {
        input.personId = personId
      } else {
        input.categoryId = categoryId
      }
    case .in:
      if let personId { input.personId = personId } else { input.incomeAccountId = incomeSourceId }
    }
    return input
  }

  // MARK: - Writing

  /// Adds the entry. Returns what the toast says and Undo needs, or nil (`saveError` says why).
  public func save() async -> Added? {
    guard canSave, let input = input() else { return nil }
    isSaving = true
    defer { isSaving = false }
    do {
      let detail = try await api.addTransaction(input)
      let what = trimmedDescription.isEmpty ? "" : ", \(trimmedDescription)"
      return Added(transactionId: detail.id, message: "Added \(MoneyFormatter.format(input.amount))\(what)")
    } catch {
      saveError = MoneyFeatures.message(error)
      return nil
    }
  }

  /// Undo: voids the entry just added. Returns false when that failed.
  public func undo(_ added: Added) async -> Bool {
    do {
      try await api.voidTransaction(id: added.transactionId, reason: Self.undoReason)
      return true
    } catch {
      saveError = MoneyFeatures.message(error)
      return false
    }
  }
}
