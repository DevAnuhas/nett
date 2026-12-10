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

  /// The representative explains the hint. The normal group action still names how many it files.
  public static func groupProvenanceLabel(_ group: QuestionGroup, optionId: String) -> String? {
    guard let ai = group.ai, ai.preselected == optionId else { return nil }
    return ai.provenance.label
  }

  public static func groupReviewTitle(_ group: QuestionGroup, disclosureApproved: Bool) -> String? {
    if group.ai?.proposal?.isConfirmable == true { return "Review remembered split" }
    return disclosureApproved ? "Review one payment" : nil
  }

  /// The pre-selected option the card shows first (docs/ai.md §3.6): the server's, when it is one of
  /// the one-tap answers. A pre-selection naming "Something else" (not an answer a tap can give) or
  /// an option the card doesn't have is ignored, and the best guess leads as before.
  public static func preselected(_ question: QuestionCard) -> QuestionOption? {
    guard let option = question.preselectedOption else { return nil }
    return split(question.options).choices.contains(option) ? option : nil
  }

  /// The option that leads: the pre-selected one when the server says where it came from (docs/ai.md
  /// §3.6), else the best guess.
  public static func firstOptionId(_ question: QuestionCard) -> String {
    preselected(question)?.id ?? question.bestOptionId
  }

  /// The words above the leading option ("Suggested", "Your rule", "You confirmed this before"); nil
  /// when nothing is pre-selected.
  public static func provenanceLabel(_ question: QuestionCard) -> String? {
    preselected(question) == nil ? nil : question.provenance?.label
  }

  /// VoiceOver's hint for an option: "Best guess" on the best guess, unless a caption already says
  /// where it came from (the caption is in the label; a hint would read it twice).
  public static func optionHint(isBestGuess: Bool, provenance: String?) -> String {
    provenance == nil && isBestGuess ? "Best guess" : ""
  }

  /// The remembered split "Use this" opens: one that can be confirmed, on a question Something else
  /// can work out from words (the sheet opens on its preview). Nil otherwise.
  public static func usableRemembered(_ question: QuestionCard) -> RememberedSplitProposal? {
    guard let remembered = question.proposal, remembered.isConfirmable,
      PickerTarget.question(question).explainable != nil
    else { return nil }
    return remembered
  }

  /// A single's one-tap answers, the leading option first (`firstOptionId`: the pre-selection, else
  /// the best guess; the server already orders them so, and this keeps it true if it ever does not).
  public static func singleChoices(_ question: QuestionCard) -> (choices: [QuestionOption], other: QuestionOption?) {
    let (choices, other) = split(question.options)
    let first = firstOptionId(question)
    let best = choices.filter { $0.id == first }
    return (best + choices.filter { $0.id != first }, other)
  }

  /// The best-guess answer a leading swipe gives, or nil when the best guess needs more than a tap
  /// (a cash count needs the amount; voiding needs a confirmation). Always the best guess
  /// (`bestOptionId`, the owner's rule "full swipe = best guess"), whatever a pre-selection puts
  /// first on the card.
  public static func swipeAnswer(_ question: QuestionCard) -> QuestionOption? {
    let choices = split(question.options).choices
    // The best guess, else the first answer (as before pre-selections: the server's order).
    guard let best = choices.first(where: { $0.id == question.bestOptionId }) ?? choices.first,
      !needsCount(best.action), !isDestructive(best.action)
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

  /// Whether the list has a search field: every list but `void`, which offers two reasons.
  public var isSearchable: Bool { self != .void }

  /// What an empty list says: nothing matches what was typed, or, with nothing typed, there is
  /// nothing of this kind yet ("No people yet.", never "No one by that name." over an empty field).
  public func emptyText(searching query: String) -> String {
    let searching = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    switch self {
    case .category: return searching ? "No category by that name." : "No categories yet."
    case .income: return searching ? "No income source by that name." : "No income sources yet."
    case .person: return searching ? "No one by that name." : "No people yet."
    case .transfer: return searching ? "No account by that name." : "No other accounts yet."
    case .void: return ""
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
  /// A remembered split to open the sheet on ("Use this" on a card): its preview, ready to confirm.
  public var prefill: RememberedSplitProposal? = nil

  /// The question "Something else" can work out from the person's own words (docs/ai.md §5.1):
  /// one question about one payment, asking for its category or whether it was a transfer. Nil for
  /// a group and for every other kind.
  public var explainable: QuestionCard? {
    guard case .question(let question) = subject, question.transaction != nil else { return nil }
    switch question.kind {
    case .categorize, .transferOrSpend: return question
    default: return nil
    }
  }

  /// The one question the sheet files; nil for a group.
  public var singleQuestion: QuestionCard? {
    if case .question(let question) = subject { question } else { nil }
  }

  /// One sheet per question or group.
  public var id: String {
    switch subject {
    case .question(let question): "question/\(question.id)"
    case .group(let group): "group/\(group.key)"
    }
  }

  /// The sheet for a question, opened on its remembered split's preview (docs/ai.md §7).
  public static func remembered(_ question: QuestionCard) -> PickerTarget {
    var target = PickerTarget.question(question)
    target.prefill = question.proposal
    return target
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

  /// The shared `PickerLists` (the web's `toPickerData`), as the sheet's places.
  public init(_ view: AccountsView) {
    let lists = PickerLists(view)
    categories = lists.categories.map { PickerPlace(id: $0.id, name: $0.name) }
    incomeSources = lists.incomeSources.map { PickerPlace(id: $0.id, name: $0.name) }
    people = lists.people.map { PickerPlace(id: $0.id, name: $0.name) }
    accounts = lists.accounts.map { PickerPlace(id: $0.id, name: $0.name) }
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
    VoidReason(reason: "duplicate", label: "It is a duplicate", hint: "The same money is already in Nett"),
    VoidReason(reason: "never_happened", label: "It never happened", hint: "A cancelled or test charge"),
  ]

  /// What voiding does, said before it is done.
  public static let consequence =
    "Voided transactions stay in your history but no longer count. Statement rows cannot be voided."

  // MARK: The confirmation

  /// One confirmation for every void in Questions, from a card's answer or from Something else's
  /// reasons (trust rule 3): the same title and button whichever way it was reached. The button says
  /// what it does, never the answer's own label (a candidate-match answer names another payment).
  public static let confirmTitle = "Void this payment?"
  public static let confirmButton = "Void this payment"
  public static let keepButton = "Keep it"

  /// The payment being voided, then what voiding does: "SAMPLE GROCER, Rs 180.00 on 9 Dec. Voided
  /// transactions stay…". The question's own payment, with its plain title (D-044); only what
  /// voiding does when the question has no payment.
  public static func confirmMessage(_ question: QuestionCard, today: LocalDate) -> String {
    guard let payment = question.transaction else { return consequence }
    let title = TimelineText.title(for: payment, ownPlaces: nil)
    let day = DayText.shortDate(payment.purchaseDate, today: today)
    return "\(title), \(MoneyFormatter.format(payment.amount.magnitude)) on \(day). \(consequence)"
  }
}

/// Money in that is not income: a one-off sale, never a rule (the next credit is not a sale too).
public enum AssetSaleChoice {
  public static let label = "Sold something"
  public static let hint = "Not income: a phone, a car, shares. Never counts toward salary or savings."
}
