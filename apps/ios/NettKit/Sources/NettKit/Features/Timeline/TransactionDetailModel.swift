import Foundation
import Observation

/// One transaction with its evidence, lines and links (the detail sheet), and the three writes it
/// offers:
///
/// - **Change category** (`editTransaction`): reversible, so it is applied at once and Undo
///   re-files it under the category it had. Offered for a transaction filed under one category
///   with no open question (an open question is answered in Questions, where the answer can also
///   teach a rule).
/// - **This never happened** (`voidTransaction`): irreversible; the screen confirms first. Offered
///   only where the server allows it (`TransactionText.canVoid`).
/// - **Undo rule** (`undoRule`): irreversible; the confirmation says how many go back to Questions.
@MainActor
@Observable
public final class TransactionDetailModel {
  public enum Phase: Equatable, Sendable {
    case loading
    case loaded
    case failed(String)
  }

  /// The write running now, for the buttons' loading states.
  public enum Work: Equatable, Sendable {
    case changingCategory
    case voiding
    case undoingRule
  }

  /// A category change Undo can reverse.
  public struct CategoryChange: Equatable, Sendable {
    public var transactionId: String
    public var from: NamedRef
    public var to: NamedRef
    /// "Filed as Groceries".
    public var message: String { "Filed as \(to.name)" }
  }

  /// What the Undo-rule confirmation says.
  public struct RuleConfirmation: Equatable, Sendable {
    public var title: String
    public var message: String
    public var button: String
  }

  /// The reason stored with a void from this sheet ("Void: never happened").
  public static let voidReason = "never happened"

  public let id: String
  public private(set) var phase: Phase = .loading
  public private(set) var detail: TransactionDetail?
  public private(set) var categories: [NamedRef] = []
  public private(set) var work: Work?
  /// The last write's failure, for an alert.
  public var actionError: String?
  /// How many transactions the rule has filed (for the confirmation), once known.
  public private(set) var ruleHitCount: Int?
  public private(set) var timeZone: TimeZone

  private let api: any NettAPI
  private let now: @Sendable () -> Date
  private var ownPlaces: [String]?

  public init(id: String, api: any NettAPI, now: @escaping @Sendable () -> Date = { Date() }) {
    self.id = id
    self.api = api
    self.now = now
    timeZone = .current  // until the profile says the owner's
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }

  // MARK: - Reading

  /// The transaction, the owner's time zone, places and categories, and the rule's hit count.
  public func load() async {
    async let profile = try? api.me()
    async let accounts = try? api.accounts()
    do {
      let detail = try await api.transaction(id: id)
      if let zone = await profile.flatMap({ TimeZone(identifier: $0.timeZone) }) { timeZone = zone }
      if let accounts = await accounts {
        ownPlaces = accounts.accounts.map(\.name)
        categories = PickerLists(accounts).categories
      }
      self.detail = detail
      phase = .loaded
      await loadRuleHits()
    } catch {
      guard let message = MoneyFeatures.message(error) else { return }  // cancelled: nothing to say
      if detail == nil { phase = .failed(message) } else { actionError = message }
    }
  }

  private func loadRuleHits() async {
    guard let rule = detail?.rule else {
      ruleHitCount = nil
      return
    }
    ruleHitCount = (try? await api.rules())?.first { $0.id == rule.id }?.hitCount
  }

  public var title: String {
    guard let detail else { return "Transaction" }
    return TimelineText.title(for: detail, ownPlaces: ownPlaces)
  }

  public var recordedAs: String? { detail.flatMap { TimelineText.recordedAs(for: $0, title: title) } }
  public var stateLine: StateLine? { detail.map(TransactionText.stateLine(for:)) }

  public var charged: String? {
    detail.flatMap { TransactionText.charged(original: $0.original, fxRatePpm: $0.fxRatePpm, currency: $0.amount.currency) }
  }

  /// "Eating out, 1 Dec" under the title (the place is in the lines).
  public var subtitle: String? {
    guard let detail else { return nil }
    return TimelineText.subtitle(
      title: title, parts: [detail.counterpartLabel, DayText.shortDate(detail.purchaseDate, today: today)])
  }

  public var canVoid: Bool { detail.map(TransactionText.canVoid) ?? false }

  /// The category it is filed under, when "Change category" applies (see the type's notes).
  public var currentCategory: NamedRef? {
    guard let detail, detail.state != .void, !detail.hasOpenQuestion else { return nil }
    let sideLines = detail.lines.filter { !Self.moneyKinds.contains($0.accountKind) }
    guard sideLines.count == 1, let line = sideLines.first, line.accountKind == .expense else { return nil }
    return NamedRef(id: line.accountId, name: line.accountName)
  }

  public var canChangeCategory: Bool { currentCategory != nil && !categoryChoices.isEmpty }

  /// Every category but the current one.
  public var categoryChoices: [NamedRef] {
    categories.filter { $0.id != currentCategory?.id }
  }

  static let moneyKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment]

  public var shareSummary: String? {
    detail.map { TransactionText.shareSummary($0, title: title, today: today) }
  }

  // MARK: - Change category

  /// Files the transaction under `category`. Returns what Undo needs, or nil when it failed
  /// (`actionError` says why).
  public func changeCategory(to category: NamedRef) async -> CategoryChange? {
    guard work == nil, let from = currentCategory, from.id != category.id else { return nil }
    work = .changingCategory
    defer { work = nil }
    do {
      detail = try await api.editTransaction(
        id: id, EditTransactionInput(classify: .classify(.categorize(categoryId: category.id)), saveAsRule: false))
      return CategoryChange(transactionId: id, from: from, to: category)
    } catch {
      actionError = MoneyFeatures.message(error)
      return nil
    }
  }

  /// Undo: files it back under the category it had.
  public func undo(_ change: CategoryChange) async {
    do {
      let restored = try await api.editTransaction(
        id: change.transactionId,
        EditTransactionInput(classify: .classify(.categorize(categoryId: change.from.id)), saveAsRule: false))
      if restored.id == id { detail = restored }
    } catch {
      actionError = MoneyFeatures.message(error)
    }
  }

  // MARK: - Void

  /// What the confirmation says before voiding.
  public var voidConfirmation: String {
    guard let detail else { return "" }
    let amount = MoneyFormatter.format(detail.amount.magnitude)
    return "\(amount) at \(title) stops counting in your balances and spending. It stays in your history as void. This can't be undone."
  }

  /// Voids it as never happened. True on success.
  public func voidTransaction() async -> Bool {
    guard work == nil, canVoid else { return false }
    work = .voiding
    defer { work = nil }
    do {
      try await api.voidTransaction(id: id, reason: Self.voidReason)
      detail = try await api.transaction(id: id)
      return true
    } catch {
      actionError = MoneyFeatures.message(error)
      return false
    }
  }

  // MARK: - Undo rule

  public var ruleConfirmation: RuleConfirmation? {
    detail?.rule.map { Self.ruleConfirmation(summary: $0.summary, hits: ruleHitCount) }
  }

  /// The web's Rules wording: the summary, then what goes back to Questions.
  static func ruleConfirmation(summary: String, hits: Int?) -> RuleConfirmation {
    let consequence: String
    switch hits {
    case 0?: consequence = "It has not filed anything yet."
    case 1?: consequence = "The transaction it filed goes back to Questions."
    case let count?: consequence = "The \(count) transactions it filed go back to Questions."
    case nil: consequence = "The transactions it filed go back to Questions."
    }
    return RuleConfirmation(title: "Undo this rule?", message: "\(summary). \(consequence)", button: "Undo rule")
  }

  /// Undoes the rule that filed this transaction. Returns the toast's words, or nil on failure.
  public func undoRule() async -> String? {
    guard work == nil, let rule = detail?.rule else { return nil }
    work = .undoingRule
    defer { work = nil }
    do {
      let result = try await api.undoRule(id: rule.id)
      detail = try await api.transaction(id: id)
      ruleHitCount = nil
      return Self.ruleRemovedMessage(count: result.revertedTransactionIds.count)
    } catch {
      actionError = MoneyFeatures.message(error)
      return nil
    }
  }

  /// The web's toast: "Rule removed. 3 transactions are back in Questions."
  static func ruleRemovedMessage(count: Int) -> String {
    switch count {
    case 0: "Rule removed"
    case 1: "Rule removed. 1 transaction is back in Questions."
    default: "Rule removed. \(count) transactions are back in Questions."
    }
  }
}
