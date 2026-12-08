import Foundation

// Questions, question groups and rules: packages/server/src/contracts.ts and contracts-groups.ts.
// The action unions (OptionAction, RuleAction, QuestionAnswer) are in Actions.swift.

/// An option of a question (`QuestionOption`).
public struct QuestionOption: Codable, Hashable, Sendable, Identifiable {
  /// Stable within the question: 'a', 'b', 'c', 'd', 'other'.
  public var id: String
  /// Short and tappable: 'Groceries', 'Kamal owes me', 'Transfer to Sampath'.
  public var label: String
  public var hint: String?
  public var action: OptionAction
  /// Offer "Save as a rule" for this option.
  public var rulable: Bool

  public init(id: String, label: String, hint: String? = nil, action: OptionAction, rulable: Bool) {
    self.id = id
    self.label = label
    self.hint = hint
    self.action = action
    self.rulable = rulable
  }
}

/// One open question (`QuestionCard`).
public struct QuestionCard: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var kind: QuestionKind
  /// One plain line: 'Rs 15,000.00 to K PERERA on 3 Nov. What was it?'
  public var prompt: String
  public var detail: String?
  /// Best guess first.
  public var options: [QuestionOption]
  public var bestOptionId: String
  public var amount: Money?
  public var urgent: Bool
  public var transaction: TransactionListItem?
  public var createdAt: Date
  /// Where the pre-selected option came from (docs/ai.md §3.6). Nil until the server sends it.
  public var provenance: QuestionProvenance?
  /// The option to show first and selected, paired with `provenance`. Nil until the server sends it.
  public var preselectedOptionId: String?
  /// A remembered split ready to confirm (docs/ai.md §7): a pre-fill, never applied by itself.
  public var proposal: RememberedSplitProposal?

  public init(
    id: String, kind: QuestionKind, prompt: String, detail: String? = nil, options: [QuestionOption],
    bestOptionId: String, amount: Money?, urgent: Bool = false, transaction: TransactionListItem?, createdAt: Date,
    provenance: QuestionProvenance? = nil, preselectedOptionId: String? = nil, proposal: RememberedSplitProposal? = nil
  ) {
    self.id = id
    self.kind = kind
    self.prompt = prompt
    self.detail = detail
    self.options = options
    self.bestOptionId = bestOptionId
    self.amount = amount
    self.urgent = urgent
    self.transaction = transaction
    self.createdAt = createdAt
    self.provenance = provenance
    self.preselectedOptionId = preselectedOptionId
    self.proposal = proposal
  }

  /// The best-guess option.
  public var bestOption: QuestionOption? { options.first { $0.id == bestOptionId } }

  /// The AI fields as one value, when the server sent a provenance.
  public var aiFields: QuestionAIFields? {
    provenance.map { QuestionAIFields(provenance: $0, preselectedOptionId: preselectedOptionId, proposal: proposal) }
  }

  /// The option to put first, pre-selected: the server's, when its provenance has words and it is one
  /// of the options (docs/ai.md §3.6); nil otherwise (the best guess leads, as before).
  public var preselectedOption: QuestionOption? {
    guard let id = aiFields?.preselected else { return nil }
    return options.first { $0.id == id }
  }
}

/// Open classify questions that one answer and one rule file together (`QuestionGroup`).
public struct QuestionGroup: Codable, Hashable, Sendable, Identifiable {
  /// `questionGroupKey`; send back as `AnswerGroupInput.groupKey`.
  public var key: String
  /// Display name, e.g. 'SAMPLE CAFE'.
  public var label: String
  public var kind: QuestionKind
  /// Open questions in the group (>= 2).
  public var count: Int
  /// Sum of member amounts (absolute), one currency.
  public var total: Money
  public var firstDate: String
  public var lastDate: String
  /// From the representative member.
  public var options: [QuestionOption]
  public var bestOptionId: String
  /// The member whose options are shown; send as `AnswerGroupInput.questionId` with an option answer.
  public var representativeQuestionId: String
  /// Provenance and a possible preview for the representative payment alone.
  public var ai: QuestionAIFields?
  /// Up to 3 members, newest first.
  public var sample: [TransactionListItem]

  public var id: String { key }

  public init(
    key: String, label: String, kind: QuestionKind, count: Int, total: Money, firstDate: String, lastDate: String,
    options: [QuestionOption], bestOptionId: String, representativeQuestionId: String, sample: [TransactionListItem],
    ai: QuestionAIFields? = nil
  ) {
    self.key = key
    self.label = label
    self.kind = kind
    self.count = count
    self.total = total
    self.firstDate = firstDate
    self.lastDate = lastDate
    self.options = options
    self.bestOptionId = bestOptionId
    self.representativeQuestionId = representativeQuestionId
    self.sample = sample
    self.ai = ai
  }

  public var bestOption: QuestionOption? { options.first { $0.id == bestOptionId } }
}

/// "Teach nett: 3 of 9 merchants" (`ReviewProgress`).
public struct ReviewProgress: Codable, Hashable, Sendable {
  /// Distinct group keys resolved in the current backlog.
  public var taught: Int
  /// taught + open groups.
  public var total: Int

  public init(taught: Int, total: Int) {
    self.taught = taught
    self.total = total
  }
}

/// `GET /v1/questions` (`ReviewQueue`).
public struct ReviewQueue: Codable, Hashable, Sendable {
  /// count >= 2, sorted by total desc.
  public var groups: [QuestionGroup]
  /// Every other open question.
  public var singles: [QuestionCard]
  /// Null when there are no open groups.
  public var progress: ReviewProgress?

  public init(groups: [QuestionGroup], singles: [QuestionCard], progress: ReviewProgress?) {
    self.groups = groups
    self.singles = singles
    self.progress = progress
  }

  /// Groups + singles: the Questions tab badge.
  public var openCount: Int { groups.count + singles.count }
}

/// `POST /v1/question-groups/answer` (`AnswerGroupInput`).
public struct AnswerGroupInput: Codable, Hashable, Sendable {
  public var groupKey: String
  /// Must be an answer a rule can be derived from.
  public var answer: QuestionAnswer
  /// With an option answer: the group's `representativeQuestionId` the option was read from.
  public var questionId: String?

  public init(groupKey: String, answer: QuestionAnswer, questionId: String? = nil) {
    self.groupKey = groupKey
    self.answer = answer
    self.questionId = questionId
  }
}

/// `AnswerGroupResult`.
public struct AnswerGroupResult: Codable, Hashable, Sendable {
  public var groupKey: String
  /// Always saved: a group answer teaches.
  public var rule: RuleRef
  public var resolvedQuestionIds: [String]
  public var transactionIds: [String]

  public init(groupKey: String, rule: RuleRef, resolvedQuestionIds: [String], transactionIds: [String]) {
    self.groupKey = groupKey
    self.rule = rule
    self.resolvedQuestionIds = resolvedQuestionIds
    self.transactionIds = transactionIds
  }
}

/// `AnswerQuestionResult`.
public struct AnswerQuestionResult: Codable, Hashable, Sendable {
  public var questionId: String
  public var transactionId: String?
  /// "Saved as a rule" + Undo.
  public var rule: RuleRef?
  /// Other open questions this answer resolved (same rule applied to them).
  public var autoResolvedQuestionIds: [String]

  public init(questionId: String, transactionId: String?, rule: RuleRef?, autoResolvedQuestionIds: [String]) {
    self.questionId = questionId
    self.transactionId = transactionId
    self.rule = rule
    self.autoResolvedQuestionIds = autoResolvedQuestionIds
  }
}

/// A saved rule (`RuleView`).
public struct RuleView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  /// 'Description contains "K PERERA" on ComBank -> Rent'.
  public var summary: String
  public var accountId: String?
  public var matchField: RuleMatchField
  public var matchOp: RuleMatchOp
  public var pattern: String
  public var direction: RuleDirection
  public var action: RuleAction
  public var hitCount: Int
  public var lastHitAt: Date?
  public var active: Bool
  public var createdVia: RuleOrigin
  public var createdAt: Date
  public var undoneAt: Date?

  public init(
    id: String, summary: String, accountId: String? = nil, matchField: RuleMatchField, matchOp: RuleMatchOp,
    pattern: String, direction: RuleDirection, action: RuleAction, hitCount: Int, lastHitAt: Date? = nil,
    active: Bool, createdVia: RuleOrigin, createdAt: Date, undoneAt: Date? = nil
  ) {
    self.id = id
    self.summary = summary
    self.accountId = accountId
    self.matchField = matchField
    self.matchOp = matchOp
    self.pattern = pattern
    self.direction = direction
    self.action = action
    self.hitCount = hitCount
    self.lastHitAt = lastHitAt
    self.active = active
    self.createdVia = createdVia
    self.createdAt = createdAt
    self.undoneAt = undoneAt
  }
}

/// `POST /v1/rules/:id/undo` (`UndoRuleResult`).
public struct UndoRuleResult: Codable, Hashable, Sendable {
  public var ruleId: String
  /// Transactions the rule had filed that went back to review (each gets a question again).
  public var revertedTransactionIds: [String]

  public init(ruleId: String, revertedTransactionIds: [String]) {
    self.ruleId = ruleId
    self.revertedTransactionIds = revertedTransactionIds
  }
}
