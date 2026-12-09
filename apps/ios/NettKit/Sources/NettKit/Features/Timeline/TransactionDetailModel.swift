import Foundation
import Observation

/// One transaction with its evidence, lines and links (the detail sheet), and the three writes it
/// offers:
///
/// - **Change category** (`refile`, owner 4 Dec): files it under the category and saves a rule for
///   its merchant, like a group answer, so nett learns. Before the tap the sheet says what the rule
///   will file (`checkRefile`); after it, Undo removes the rule (what it filed goes back to
///   Questions) and re-files the payment under the category it had. Offered for a transaction
///   filed under one category with no open question (an open question is answered in Questions).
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
    /// The rule it is filed by (nil: none could be derived, or Undo already removed it). Undo removes
    /// it only when this change `created` it.
    public var rule: RefileResult.Rule?
    /// How many waiting payments the rule filed with it.
    public var alsoFiled: Int
    /// "Filed as Groceries · Saved as a rule" (RefileText.filed).
    public var message: String { RefileText.filed(as: to.name, rule: rule, alsoFiled: alsoFiled) }
  }

  /// What the Change category sheet knows about the category picked: being checked, what filing
  /// there will do, or why it can't say (then it can't file either).
  public enum RefileCheck: Equatable, Sendable {
    case checking(NamedRef)
    case ready(NamedRef, RefilePreview)
    case failed(NamedRef, String)

    public var category: NamedRef {
      switch self {
      case .checking(let category), .ready(let category, _), .failed(let category, _): category
      }
    }
  }

  /// How an Undo of a category change went.
  public enum UndoOutcome: Equatable, Sendable {
    /// Everything is back; `announcement` says what went back to Questions, if anything did.
    case undone(announcement: String?)
    /// Something is not back yet: `message` says what, and Try again runs `remaining`.
    case failed(remaining: CategoryChange, message: String)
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
  /// The Change category sheet's pick and what filing there will do.
  public private(set) var refileCheck: RefileCheck?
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
    // A cash count's gap sits under "Cash, untracked", not a category the owner chose: the server
    // refuses to re-file it until the owner decides, so it is never offered.
    guard let detail, detail.state != .void, !detail.hasOpenQuestion, detail.kind != .cashGap else { return nil }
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

  /// Asks what filing under `category` would do, for the sheet to say before the tap. A later pick
  /// replaces it (an answer for an earlier pick is dropped).
  public func checkRefile(_ category: NamedRef) async {
    refileCheck = .checking(category)
    do {
      let preview = try await api.refilePreview(id: id, categoryId: category.id)
      guard refileCheck?.category == category else { return }
      refileCheck = .ready(category, preview)
    } catch {
      guard let message = MoneyFeatures.message(error), refileCheck?.category == category else { return }
      refileCheck = .failed(category, message)
    }
  }

  /// Forgets the sheet's pick (it closed).
  public func clearRefileCheck() { refileCheck = nil }

  /// The pick whose check failed, for the sheet's Try again: tapping the same category again
  /// doesn't re-run the check, so without it the only way out was another category and back.
  public var failedRefileCheck: NamedRef? {
    if case .failed(let category, _)? = refileCheck { category } else { nil }
  }

  /// What the sheet says under the pick, once known.
  public var refileConsequence: String? {
    switch refileCheck {
    case .ready(_, let preview)?: RefileText.consequence(preview)
    case .failed(_, let message)?: "Couldn't check what this files. \(message)"
    case .checking?: "Checking what this files…"
    case nil: nil
    }
  }

  /// Filing is offered once the sheet has said what it does for that very category.
  public func canFile(as category: NamedRef) -> Bool {
    guard work == nil, case .ready(let checked, _)? = refileCheck else { return false }
    return checked == category
  }

  /// Files the transaction under `category` and saves the rule the sheet described. Returns what
  /// Undo needs, or nil when it failed (`actionError` says why).
  public func changeCategory(to category: NamedRef) async -> CategoryChange? {
    guard canFile(as: category), let from = currentCategory, from.id != category.id else { return nil }
    work = .changingCategory
    defer { work = nil }
    do {
      let result = try await api.refile(id: id, categoryId: category.id)
      detail = result.transaction
      refileCheck = nil
      return CategoryChange(
        transactionId: id, from: from, to: category, rule: result.rule, alsoFiled: result.alsoFiledTransactionIds.count)
    } catch {
      actionError = MoneyFeatures.message(error)
      return nil
    }
  }

  /// Undo, in this order so a failure never leaves a rule filing new payments the owner took back:
  /// 1. a rule this change created is removed (`undoRule`): what it filed goes back to Questions,
  ///    each with a fresh question; the re-filed payment is not linked to it, so it stays. A rule
  ///    the owner already had (reused, `created` false) is never touched: Undo never reverses more
  ///    than the change did;
  /// 2. the payment is filed back under the category it had (`editTransaction`, no rule).
  /// A failure says what is not back yet and leaves Try again only the step that remains.
  public func undo(_ change: CategoryChange) async -> UndoOutcome {
    var remaining = change
    var announcement: String?
    if let rule = change.rule, rule.created {
      do {
        let undone = try await api.undoRule(id: rule.id)
        announcement = undone.revertedTransactionIds.isEmpty ? nil : QuestionText.undone(undone)
        remaining.rule = nil
      } catch {
        return .failed(remaining: change, message: "Couldn't undo that. \(Self.reason(error))")
      }
    }
    do {
      let restored = try await api.editTransaction(
        id: change.transactionId,
        EditTransactionInput(classify: .classify(.categorize(categoryId: change.from.id)), saveAsRule: false))
      if restored.id == id { detail = restored }
      if change.rule?.created == false { announcement = RefileText.filedBack(under: change.from.name) }
      return .undone(announcement: announcement)
    } catch {
      let message =
        change.rule?.created == true
        ? "The rule is removed, but the payment is still under \(change.to.name). \(Self.reason(error))"
        : "Couldn't put it back under \(change.from.name). \(Self.reason(error))"
      return .failed(remaining: remaining, message: message)
    }
  }

  /// A failure's words; a cancellation reads as a generic failure here (Undo must say something).
  private static func reason(_ error: any Error) -> String {
    MoneyFeatures.message(error) ?? APIError.server("").userMessage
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
