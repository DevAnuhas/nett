import Foundation
import Observation

/// Who owes whom, in words, from a person's balance in one currency (+ they owe me, − I owe them;
/// web `lib/format/person.ts`).
public struct PersonStanding: Hashable, Sendable {
  /// `Ama owes you`, `You owe Kamal`, `All square`.
  public let text: String
  /// The size of what is owed, never negative.
  public let amount: Money
  /// The settlement that would clear it; nil when nothing is owed.
  public let settles: SettleDirection?

  public init(name: String, balance: Money?) {
    let minor = balance?.minor ?? 0
    amount = Money(minor: minor, currency: balance?.currency ?? "LKR").magnitude
    if minor > 0 {
      text = "\(name) owes you"
      settles = .theyPaidMe
    } else if minor < 0 {
      text = "You owe \(name)"
      settles = .iPaidThem
    } else {
      text = "All square"
      settles = nil
    }
  }

  /// `Ama owes you Rs 2,000.00`, `All square`.
  public var sentence: String { settles == nil ? text : "\(text) \(MoneyFormatter.format(amount))" }
}

/// The People list's sections: the web lists everyone in one card; the app splits them (proposed).
public struct PeopleSections: Hashable, Sendable {
  /// Someone with any balance they owe you.
  public let owesYou: [PersonBalance]
  /// Someone with any balance you owe them (a person owed both ways appears in both).
  public let youOwe: [PersonBalance]
  public let allSquare: [PersonBalance]

  public init(_ people: [PersonBalance]) {
    owesYou = people.filter { $0.balances.contains { $0.minor > 0 } }
    youOwe = people.filter { $0.balances.contains { $0.minor < 0 } }
    allSquare = people.filter { $0.balances.allSatisfy { $0.minor == 0 } }
  }
}

/// The "Add person" sheet (web `AddPersonSheet` + `addPersonAction`): a name, and optionally how
/// their name appears on statements, so money from them settles what they owe without asking.
public struct AddPersonForm: Hashable, Sendable {
  public var name: String
  public var payeePattern: String

  public init(name: String = "", payeePattern: String = "") {
    self.name = name
    self.payeePattern = payeePattern
  }

  /// `Add Ama`, or `Add person` before a name.
  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? "Add person" : "Add \(trimmed)"
  }

  public func validate() -> Result<CreateAccountInput, PlacesProblem> {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .failure(PlacesProblem("Give the person a name.")) }
    if trimmed.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let pattern = PayeePattern.normalize(payeePattern)
    guard !pattern.isEmpty else { return .success(CreateAccountInput(kind: .person, name: trimmed, aliases: [])) }
    if !(2...80).contains(pattern.count) {
      return .failure(PlacesProblem("A payee pattern is 2-80 characters of the statement description"))
    }
    return .success(
      CreateAccountInput(kind: .person, name: trimmed, aliases: [AccountAliasInput(kind: .payeePattern, value: pattern)]))
  }
}

/// Recording money that moved between you and a person, either way (web `SettleUpSheet`).
public struct SettleForm: Hashable, Sendable, Identifiable {
  public let personId: String
  public let name: String
  public var direction: SettleDirection
  /// In the currency being settled.
  public var amount: AmountInput
  public var accountId: String?
  public var date: LocalDate
  public var note: String
  /// The sheet's title: the words of the button that opened it (`title(name:settles:)`).
  public let title: String

  /// Prefilled from the standing: the direction that clears it and the amount owed.
  public init(person: PersonBalance, currency: String? = nil, accountId: String?, today: LocalDate) {
    personId = person.personId
    name = person.name
    let balance: Money? = currency.map { code in person.balances.first { $0.currency == code } ?? .zero(code) }
      ?? person.balances.first { $0.minor != 0 }
    let standing = PersonStanding(name: person.name, balance: balance)
    direction = standing.settles ?? .theyPaidMe
    amount = standing.amount.isZero
      ? AmountInput(currency: standing.amount.currency)
      : AmountInput(minor: standing.amount.minor, currency: standing.amount.currency)
    self.accountId = accountId
    date = today
    note = ""
    title = Self.title(name: person.name, settles: standing.settles != nil)
  }

  /// The Person screen's button and the sheet it opens, in the same words: `Settle up with Ama`
  /// while something is owed (the sheet opens on what clears it), else `Record a payment with Ama`.
  public static func title(name: String, settles: Bool) -> String {
    settles ? "Settle up with \(name)" : "Record a payment with \(name)"
  }

  public var currency: String { amount.currency }

  /// One settle sheet per person and currency.
  public var id: String { "\(personId)-\(currency)" }

  /// `Ama paid me` / `I paid Ama` (the web's segmented control).
  public static func directionLabel(_ direction: SettleDirection, name: String) -> String {
    direction == .theyPaidMe ? "\(name) paid me" : "I paid \(name)"
  }

  /// `Paid into` / `Paid from`.
  public var accountLabel: String { direction == .theyPaidMe ? "Paid into" : "Paid from" }

  /// `Record Rs 2,000.00 from Ama` / `Record Rs 2,000.00 to Ama`.
  public var primaryLabel: String {
    guard !amount.isEmpty, amount.minor > 0 else { return "Record settlement" }
    let money = MoneyFormatter.format(amount.money)
    return direction == .theyPaidMe ? "Record \(money) from \(name)" : "Record \(money) to \(name)"
  }

  /// What was recorded, for the Undo snackbar: `Ama paid you Rs 2,000.00` (web toast).
  public func recordedMessage(_ amount: Money) -> String {
    let money = MoneyFormatter.format(amount)
    return direction == .theyPaidMe ? "\(name) paid you \(money)" : "You paid \(name) \(money)"
  }

  public func validate() -> Result<SettlePersonInput, PlacesProblem> {
    guard amount.minor > 0 else { return .failure(PlacesProblem("Type the amount that was paid.")) }
    guard let accountId else {
      return .failure(PlacesProblem(direction == .theyPaidMe ? "Choose where the money went." : "Choose where the money came from."))
    }
    let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
    return .success(
      SettlePersonInput(
        personId: personId, amount: amount.money, direction: direction, accountId: accountId,
        date: date.description, note: trimmedNote.isEmpty ? nil : trimmedNote))
  }

  /// The reason sent when Undo voids a settlement (proposed).
  public static let undoReason = "Settlement undone"
}

/// The People screen: who owes you, whom you owe, adding people, and the shared bills summary.
@Observable
@MainActor
public final class PeopleModel {
  private let api: any NettAPI
  public private(set) var people: [PersonBalance] = []
  public private(set) var sharedBills: [PlanView.SharedBill] = []
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(api: any NettAPI) {
    self.api = api
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    async let planCall = api.plan()
    do {
      people = try await api.people()
      sharedBills = (try? await planCall)?.plan.sharedBills ?? sharedBills
      loadError = nil
      hasLoaded = true
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  public var sections: PeopleSections { PeopleSections(people) }

  /// Adds a person and lists them.
  public func add(_ input: CreateAccountInput) async throws(APIError) -> AccountSummary {
    let api = self.api
    let created = try await placesCall { try await api.createAccount(input) }
    people.append(PersonBalance(personId: created.id, name: created.name, balances: [], lastActivity: nil))
    return created
  }

  /// `Split 2 ways when the description contains SAMPLE WATER BOARD. Used 2 times.` (web).
  public static func sharedBillLine(_ bill: PlanView.SharedBill) -> String {
    "Split \(bill.shares.count + 1) ways when the description contains \(bill.matchPattern). "
      + "Used \(PlacesFormat.count(bill.hitCount, "time", "times"))."
  }
}

/// One person: balances per currency, recent shared transactions, and settling up.
@Observable
@MainActor
public final class PersonModel {
  public let personId: String
  private let api: any NettAPI
  public let today: LocalDate
  public private(set) var person: PersonBalance?
  public private(set) var recent: [TransactionListItem] = []
  private var nextCursor: String?
  public private(set) var isLoadingMore = false
  /// Own money places (bank, card, cash, wallet, investment), by name, for "Paid into / from".
  public private(set) var places: [AccountSummary] = []
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(personId: String, api: any NettAPI, today: LocalDate = PlacesFormat.today()) {
    self.personId = personId
    self.api = api
    self.today = today
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    let personId = self.personId
    async let accountsCall = api.accounts()
    do {
      let everyone = try await api.people()
      guard let found = everyone.first(where: { $0.personId == personId }) else {
        loadError = .notFound("This person isn't in your list any more.")
        return
      }
      person = found
      let page = try await api.transactions(TransactionFilter(personId: personId, limit: 20))
      recent = page.items
      nextCursor = page.nextCursor
      places = Self.settlePlaces((try? await accountsCall)?.accounts ?? [])
      loadError = nil
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// Money places a settlement can move through, by name (web picker `MONEY_KINDS`).
  public static func settlePlaces(_ accounts: [AccountSummary]) -> [AccountSummary] {
    PickerLists.moneyPlaces(accounts)
  }

  /// Places in `currency` (a line on a money place must be in its currency).
  public func places(in currency: String) -> [AccountSummary] {
    places.filter { $0.currency == currency }
  }

  /// The default "Paid into / from": the cash wallet, else the first place in that currency.
  public func defaultPlace(in currency: String) -> String? {
    let usable = places(in: currency)
    return (usable.first { $0.systemRole == .cashWallet } ?? usable.first)?.id
  }

  /// One standing per currency; `All square` when nothing is owed.
  public var standings: [PersonStanding] {
    guard let person else { return [] }
    let open = person.balances.filter { $0.minor != 0 }
    return open.isEmpty ? [PersonStanding(name: person.name, balance: nil)] : open.map { PersonStanding(name: person.name, balance: $0) }
  }

  public var hasMoreRecent: Bool { nextCursor != nil }

  public func loadMoreRecent() async throws(APIError) {
    guard let cursor = nextCursor, !isLoadingMore else { return }
    isLoadingMore = true
    defer { isLoadingMore = false }
    let api = self.api
    let personId = self.personId
    let page = try await placesCall {
      try await api.transactions(TransactionFilter(personId: personId, limit: 20, cursor: cursor))
    }
    let known = Set(recent.map(\.id))
    recent += page.items.filter { !known.contains($0.id) }
    nextCursor = page.nextCursor
  }

  /// A settle form prefilled for `currency` (or the first open balance).
  public func settleForm(currency: String? = nil) -> SettleForm? {
    guard let person else { return nil }
    let firstOpen: Money? = person.balances.first { $0.minor != 0 }
    let chosen: String = currency ?? firstOpen?.currency ?? "LKR"
    return SettleForm(person: person, currency: chosen, accountId: defaultPlace(in: chosen), today: today)
  }

  /// Records the settlement, then reloads the balances and history. Returns the transaction.
  public func settle(_ input: SettlePersonInput) async throws(APIError) -> TransactionDetail {
    let api = self.api
    let detail = try await placesCall { try await api.settlePerson(input) }
    await load()
    return detail
  }

  /// Undo (proposed): voids the settlement's transaction, then reloads.
  public func undoSettlement(transactionId: String) async throws(APIError) {
    let api = self.api
    try await placesCall { try await api.voidTransaction(id: transactionId, reason: SettleForm.undoReason) }
    await load()
  }
}
