import Foundation

/// Which answers a question or a group offers, and what each sends (apps/web/src/lib/questions/
/// options.ts, groups.ts, card.ts, data/picker.ts). Pure.
public enum QuestionChoices {
  /// The one-tap choices (everything but "Something else") and "Something else" itself.
  public static func split(_ options: [QuestionOption]) -> (choices: [QuestionOption], other: QuestionOption?) {
    let other = options.first { if case .somethingElse = $0.action { true } else { false } }
    let choices = options.filter { if case .somethingElse = $0.action { false } else { true } }
    return (choices, other)
  }

  /// A group's answers: only those a rule can follow (a group answer always saves one), best guess
  /// first. "Something else" stays apart.
  public static func groupChoices(_ group: QuestionGroup) -> (choices: [QuestionOption], other: QuestionOption?) {
    let (choices, other) = split(group.options)
    let filing = choices.filter { $0.rulable && filingClassification($0.action) != nil }
    let best = filing.filter { $0.id == group.bestOptionId }
    return (best + filing.filter { $0.id != group.bestOptionId }, other)
  }

  /// A single's one-tap answers, best guess first (the server already orders them so; this keeps
  /// it true if it ever does not).
  public static func singleChoices(_ question: QuestionCard) -> (choices: [QuestionOption], other: QuestionOption?) {
    let (choices, other) = split(question.options)
    let best = choices.filter { $0.id == question.bestOptionId }
    return (best + choices.filter { $0.id != question.bestOptionId }, other)
  }

  /// The best-guess answer a leading swipe gives, or nil when the best guess needs more than a tap
  /// (a cash count needs the amount; voiding needs a confirmation).
  public static func swipeAnswer(_ question: QuestionCard) -> QuestionOption? {
    guard let best = singleChoices(question).choices.first, !needsCount(best.action), !isDestructive(best.action)
    else { return nil }
    return best
  }

  /// Whether a full leading swipe may answer at once: only when the best guess can be undone (a
  /// rulable answer saves a rule, and the Undo toast undoes it). A savings transfer, a fee split,
  /// routing or a new account has no Undo, so it needs the visible button (the trust rules: nothing
  /// that writes fires on one ambiguous gesture without Undo).
  public static func allowsFullSwipe(_ question: QuestionCard) -> Bool {
    swipeAnswer(question)?.rulable == true
  }

  /// The classification an option files, when it files the payment (categorize, person, split,
  /// transfer, income): the only answers a group takes.
  public static func filingClassification(_ action: OptionAction) -> Classification? {
    if case .classify(let classification) = action { classification } else { nil }
  }

  /// What a tap on a group's option sends: the action the card showed as a custom answer, never
  /// the option id. Ids are positions in one member's list and can name another answer by the time
  /// the tap lands (D-049). Nil for an option that cannot file a group.
  public static func groupAnswer(_ group: QuestionGroup, option: QuestionOption) -> AnswerGroupInput? {
    guard option.rulable, let classification = filingClassification(option.action) else { return nil }
    return AnswerGroupInput(groupKey: group.key, answer: .custom(.classify(classification)))
  }

  /// Voiding cannot be undone from the app: it needs a confirmation stating the consequence.
  public static func isDestructive(_ action: OptionAction) -> Bool {
    switch action {
    case .void, .voidTransaction: true
    default: false
    }
  }

  /// A cash count is answered with the counted amount, never by a tap.
  public static func needsCount(_ action: OptionAction) -> Bool {
    if case .cashCount = action { true } else { false }
  }

  /// The currency a cash count is typed in: the question's, else LKR (the web's `cashCountLabel`
  /// falls back the same way; the server records the count on the cash wallet in its currency).
  public static func countCurrency(_ question: QuestionCard) -> String {
    question.amount?.currency ?? question.transaction?.amount.currency ?? "LKR"
  }

  /// One answer's request: the option, saving a rule when the option allows one (as the server
  /// does when `saveAsRule` is left out).
  public static func singleAnswer(_ option: QuestionOption, countedMinor: Int64? = nil) -> QuestionAnswer {
    .option(id: option.id, saveAsRule: option.rulable ? true : nil, cashCountedMinor: countedMinor)
  }
}

// MARK: - "Something else"

/// One list of the "Something else" sheet.
public enum PickerTab: String, CaseIterable, Hashable, Sendable, Identifiable {
  case category, income, person, transfer, void

  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .category: "Category"
    case .income: "Income"
    case .person: "Person"
    case .transfer: "Transfer"
    case .void: "Didn’t happen"
    }
  }

  public var searchPrompt: String {
    switch self {
    case .category: "Find a category"
    case .income: "Find an income source"
    case .person: "Find a person"
    case .transfer: "Find an account"
    case .void: ""
    }
  }

  public var emptyText: String {
    switch self {
    case .category: "No category by that name."
    case .income: "No income source by that name."
    case .person: "No one by that name."
    case .transfer: "No account by that name."
    case .void: ""
    }
  }

  /// The custom answer filing under `id` in this list (nil for `void`, which takes a reason).
  public func classification(_ id: String) -> Classification? {
    switch self {
    case .category: .categorize(categoryId: id)
    case .income: .income(incomeAccountId: id)
    case .person: .person(personId: id)
    case .transfer: .transfer(toAccountId: id)
    case .void: nil
    }
  }
}

/// What "Something else" files: one question (anywhere, voided too, remembered if you like) or a
/// whole group (only where a rule can follow, and the rule is always saved).
public struct PickerTarget: Hashable, Sendable, Identifiable {
  public enum Subject: Hashable, Sendable {
    case question(QuestionCard)
    case group(QuestionGroup)
  }

  public var subject: Subject
  /// The sheet's description.
  public var prompt: String
  public var tabs: [PickerTab]
  /// What a rule would match ("Remember for SAMPLE CAFE"); nil when no rule can follow.
  public var ruleSubject: String?
  /// A group answer always saves its rule: no "remember" choice, no voiding, no asset sale.
  public var alwaysRule: Bool

  /// One sheet per question or group.
  public var id: String {
    switch subject {
    case .question(let question): "question/\(question.id)"
    case .group(let group): "group/\(group.key)"
    }
  }

  public static func question(_ question: QuestionCard) -> PickerTarget {
    let minor = question.transaction?.amount.minor ?? question.amount?.minor ?? 0
    return PickerTarget(
      subject: .question(question), prompt: question.prompt,
      tabs: [minor > 0 ? .income : .category, .person, .transfer, .void],
      ruleSubject: question.transaction.map { $0.merchant ?? $0.description }, alwaysRule: false)
  }

  public static func group(_ group: QuestionGroup) -> PickerTarget {
    let incoming: Bool =
      if let first = group.sample.first {
        first.amount.minor > 0
      } else {
        group.options.contains { if case .classify(.income) = $0.action { true } else { false } }
      }
    return PickerTarget(
      subject: .group(group), prompt: "\(group.label), \(group.count) times. What is it?",
      tabs: [incoming ? .income : .category, .person, .transfer], ruleSubject: group.label, alwaysRule: true)
  }

  /// "Saved as a rule for SAMPLE CAFE, so it files every one of them now and next time. You can undo it."
  public var alwaysRuleNote: String? {
    guard alwaysRule, let ruleSubject else { return nil }
    return "Saved as a rule for \(ruleSubject), so it files every one of them now and next time. You can undo it."
  }
}

/// A place the sheet lists.
public struct PickerPlace: Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
}

/// The sheet's lists, from `GET /v1/accounts` (the web's `toPickerData`).
public struct PickerData: Hashable, Sendable {
  public var categories: [PickerPlace]
  public var incomeSources: [PickerPlace]
  public var people: [PickerPlace]
  /// Own money places for a transfer.
  public var accounts: [PickerPlace]

  /// Places whose purpose is "we don't know yet": filing a question under them answers nothing.
  static let notAnAnswer: Set<SystemRole> = [.uncategorised, .unidentified, .cashUntracked]
  static let moneyKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment]

  public init(_ view: AccountsView) {
    func sorted(_ places: [PickerPlace]) -> [PickerPlace] {
      places.sorted {
        $0.name.compare($1.name, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedAscending
      }
    }
    categories = sorted(view.categories.map { PickerPlace(id: $0.id, name: $0.name) })
    incomeSources = sorted(view.incomeSources.map { PickerPlace(id: $0.id, name: $0.name) })
    people = sorted(view.people.map { PickerPlace(id: $0.id, name: $0.name) })
    accounts = sorted(
      view.accounts
        .filter { !$0.archived && Self.moneyKinds.contains($0.kind) }
        .filter { account in account.systemRole.map { !Self.notAnAnswer.contains($0) } ?? true }
        .map { PickerPlace(id: $0.id, name: $0.name) })
  }

  public func places(for tab: PickerTab) -> [PickerPlace] {
    switch tab {
    case .category: categories
    case .income: incomeSources
    case .person: people
    case .transfer: accounts
    case .void: []
    }
  }

  /// Places whose name contains `query` (case and accents ignored); all of them for an empty query.
  public func places(for tab: PickerTab, matching query: String) -> [PickerPlace] {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let all = places(for: tab)
    guard !trimmed.isEmpty else { return all }
    return all.filter { $0.name.range(of: trimmed, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
  }
}

/// Why a payment is voided (the web's void picker): a reason and a deliberate second step.
public struct VoidReason: Hashable, Sendable, Identifiable, CaseIterable {
  public var reason: String
  public var label: String
  public var hint: String

  public var id: String { reason }

  public static let allCases: [VoidReason] = [
    VoidReason(reason: "duplicate", label: "It is a duplicate", hint: "The same money is already in nett"),
    VoidReason(reason: "never_happened", label: "It never happened", hint: "A cancelled or test charge"),
  ]

  /// What voiding does, said before it is done.
  public static let consequence =
    "Voided transactions stay in your history but no longer count. Statement rows cannot be voided."
}

/// Money in that is not income: a one-off sale, never a rule (the next credit is not a sale too).
public enum AssetSaleChoice {
  public static let label = "Sold something"
  public static let hint = "Not income: a phone, a car, shares. Never counts toward salary or savings."
}
