import Foundation
import Observation

/// What the screen says after a successful answer: the snackbar's message and its one action.
public struct AnswerFeedback: Hashable, Sendable {
  public enum Action: Hashable, Sendable {
    /// Undo the rule the answer saved (trust rule 2).
    case undoRule(id: String)
    /// Open the transaction the answer filed (no rule to undo).
    case view(transactionId: String)
    /// A cash count that posted a gap: Undo voids that transaction; the count stays.
    case voidCount(transactionId: String)
    /// Filed from the person's own words (a confirmed AI proposal): Undo takes back everything it
    /// wrote, with the version that was confirmed (docs/ai.md §5.7).
    case undoProposal(id: String, version: Int)
    /// Nothing to undo or open; the snackbar just confirms.
    case none
  }

  public var message: String
  public var action: Action
}

/// Where a `?q=<id>` link lands.
public enum QuestionFocus: Hashable, Sendable {
  case single(id: String)
  case group(key: String)
  /// Not listed: answered, or (when groups are open) one of a group's payments.
  case missed(message: String)
  /// The question could not be read (offline, a server error): nothing is known about it, so the
  /// screen says so as a problem, not as done, and offers Try again.
  case unreadable(message: String)
}

/// The open questions and everything answered on this phone that the server has not caught up
/// with yet (the web's question stack, `useGroupAnswers` and answered-questions context in one).
///
/// One instance per signed-in session, shared by Home's card, the Questions screen and the tab
/// badge, so an answer anywhere shows everywhere at once. The server's queue is the truth; on top
/// of it a small overlay only ever hides what was answered here:
///
/// - an answer hides its card at once (optimistic) and brings it back if it fails;
/// - a read that started before an answer finished cannot bring that card back (it keeps the
///   overlay); a read that started after it is the truth, so a group answered here that the server
///   lists again (undone elsewhere, a new payment) shows again.
@MainActor
@Observable
public final class QuestionsModel {
  public enum Phase: Equatable, Sendable {
    case idle, loading, loaded, failed(APIError)
  }

  /// The queue limit the screen reads (as the web, `QUEUE_LIMIT`).
  public static let limit = 50

  public private(set) var phase: Phase = .idle
  /// The server's last read.
  public private(set) var queue: ReviewQueue?
  /// A failed answer or Undo, for an alert; cleared with `clearProblem()`.
  public private(set) var problem: APIError?
  /// Group keys and question ids with an answer in flight (their buttons are disabled).
  public private(set) var pending: Set<String> = []

  /// Answered here: group key / question id -> when the answer finished (`finished` at that
  /// moment); absent from `done` while in flight.
  private var hiddenGroups: Set<String> = []
  private var hiddenQuestions: Set<String> = []
  private var done: [String: Int] = [:]
  /// Answers finished so far (a clock that only counts answers).
  private var finished = 0
  /// Reads started so far, and the newest one applied (an older read never replaces a newer one).
  private var readsStarted = 0
  private var newestApplied = 0
  private var lastLimit = QuestionsModel.limit
  private var merchantLogoRead = 0
  public private(set) var merchantLogos: [String: String] = [:]

  /// An open question a link opened that the queue does not list (a group's member, or a single
  /// beyond the page): shown first among the singles until it is answered.
  private var linked: QuestionCard?

  /// Groups whose answer succeeded here and was not undone: progress then stays at all taught.
  private var taughtHere: Set<String> = []
  /// The last total the server reported, for "N of N" once it reports none.
  private var lastTotal: Int?
  /// The group each saved rule came from, so Undo brings its card back at once.
  private var ruleGroups: [String: QuestionGroup] = [:]

  private let api: any NettAPI

  public init(api: any NettAPI) {
    self.api = api
  }

  // MARK: - What the screens show

  /// Merchants first, largest first, minus those answered here.
  public var groups: [QuestionGroup] {
    queue?.groups.filter { !hiddenGroups.contains($0.key) } ?? []
  }

  /// Every other question, one by one, minus those answered here; a question a link opened that
  /// the queue does not list comes first.
  public var singles: [QuestionCard] {
    let listed = queue?.singles ?? []
    let extra = linked.flatMap { card in listed.contains { $0.id == card.id } ? nil : card }
    return ([extra].compactMap(\.self) + listed).filter { !hiddenQuestions.contains($0.id) }
  }

  /// The tab badge and Home's title: one per group (one answer) plus one per single.
  public var badgeCount: Int { groups.count + singles.count }

  /// "Teach nett: <taught> of <total>": the server's count plus groups answered here it still lists;
  /// after the last group answered here, it stays at all taught rather than vanish (D-053).
  public var progress: ReviewProgress? {
    if let server = queue?.progress {
      let answeredHere = (queue?.groups ?? []).filter { hiddenGroups.contains($0.key) }.count
      return ReviewProgress(taught: min(server.taught + answeredHere, server.total), total: server.total)
    }
    guard !taughtHere.isEmpty, let lastTotal else { return nil }
    return ReviewProgress(taught: lastTotal, total: lastTotal)
  }

  /// The groups section shows while there are groups or progress (it keeps "N of N" in view).
  public var showsGroupSection: Bool { !groups.isEmpty || progress != nil }

  /// Read, and nothing left to answer.
  public var isAllAnswered: Bool { queue != nil && groups.isEmpty && singles.isEmpty }

  public func isPending(_ id: String) -> Bool { pending.contains(id) }

  public func clearProblem() { problem = nil }

  // MARK: - Reading

  /// Reads the queue. A failure keeps what is on screen and says so through `phase`.
  public func load(limit: Int = QuestionsModel.limit) async {
    lastLimit = limit
    readsStarted += 1
    let read = readsStarted
    let answersBefore = finished
    if queue == nil { phase = .loading }
    do {
      let result = try await api.reviewQueue(limit: limit)
      guard read > newestApplied else { return }
      newestApplied = read
      apply(result, answersBefore: answersBefore)
    } catch {
      guard read > newestApplied else { return }
      phase = .failed(Self.apiError(error))
    }
  }

  /// Only Questions opts into this read. Neither an older app API nor a missing logo affects the queue.
  public func loadMerchantLogos(sessions: SessionManager, owner: SessionIdentity) async {
    merchantLogoRead += 1
    let read = merchantLogoRead
    guard !groups.isEmpty, await sessions.activeLocalSession(userId: owner.userId) == owner
    else {
      if merchantLogoRead == read { merchantLogos = [:] }
      return
    }
    let limit = lastLimit
    let logos = try? await SessionIdentity.$required.withValue(owner) { try await api.merchantLogos(limit: limit) }
    guard await sessions.activeLocalSession(userId: owner.userId) == owner,
      merchantLogoRead == read, !Task.isCancelled
    else { return }
    merchantLogos = logos ?? [:]
  }

  private func apply(_ read: ReviewQueue, answersBefore: Int) {
    queue = read
    phase = .loaded
    if let total = read.progress?.total { lastTotal = total }
    // Keep hiding only what is in flight or finished after this read began.
    let keep = { (id: String) in self.pending.contains(id) || (self.done[id] ?? 0) > answersBefore }
    hiddenGroups = hiddenGroups.filter(keep)
    hiddenQuestions = hiddenQuestions.filter(keep)
    done = done.filter { keep($0.key) }
  }

  /// Where a `?q=<id>` link lands: that single or the group it represents. Any other open question
  /// (a group's member, a single beyond the page) is read on its own (`GET /v1/questions/:id`) and
  /// shown first among the singles; a closed one says "This question is no longer open.", and one
  /// that could not be read is `.unreadable` (a problem with Try again, never a checkmark). Nil when
  /// the queue could not be read.
  public func locate(_ questionId: String) async -> QuestionFocus? {
    let id = questionId.lowercased()
    if queue == nil { await load() }
    guard queue != nil else { return nil }
    if let found = find(id) { return found }
    do {
      let card = try await api.question(id: questionId)
      linked = card
      hiddenQuestions.remove(card.id)
      return .single(id: card.id)
    } catch APIError.notFound {
      return .missed(message: QuestionText.linkClosed)
    } catch {
      return .unreadable(message: QuestionText.linkUnreadable)
    }
  }

  private func find(_ id: String) -> QuestionFocus? {
    if let single = singles.first(where: { $0.id.lowercased() == id }) { return .single(id: single.id) }
    if let group = groups.first(where: { $0.representativeQuestionId.lowercased() == id }) {
      return .group(key: group.key)
    }
    return nil
  }

  // MARK: - Answering a group

  /// Opens the current representative as one question. The group preview never files the other members.
  public func reviewOnePayment(_ group: QuestionGroup) async -> PickerTarget? {
    guard pending.insert(group.key).inserted else { return nil }
    defer { pending.remove(group.key) }
    do {
      let question = try await api.question(id: group.representativeQuestionId)
      if let offered = group.ai?.proposal, let fresh = QuestionChoices.usableRemembered(question),
        offered.proposalId == fresh.proposalId
      {
        return .remembered(question)
      }
      return .question(question)
    } catch is CancellationError {
      return nil
    } catch {
      await fail(with: error)
      return nil
    }
  }

  /// One tap files the whole group under `option` and saves the rule. Nil when it failed (see
  /// `problem`), the option cannot file a group, or an answer is already in flight.
  @discardableResult
  public func answer(_ group: QuestionGroup, option: QuestionOption) async -> AnswerFeedback? {
    guard let input = QuestionChoices.groupAnswer(group, option: option) else { return nil }
    return await answerGroup(group, input: input, label: option.label)
  }

  /// "Something else" for a group: a category, income source, person or own account; the rule is
  /// always saved.
  @discardableResult
  public func answer(_ group: QuestionGroup, classification: Classification, label: String) async -> AnswerFeedback? {
    let input = AnswerGroupInput(groupKey: group.key, answer: .custom(.classify(classification)))
    return await answerGroup(group, input: input, label: label)
  }

  private func answerGroup(_ group: QuestionGroup, input: AnswerGroupInput, label: String) async -> AnswerFeedback? {
    guard begin(group.key, in: &hiddenGroups) else { return nil }
    do {
      let result = try await api.answerGroup(input)
      finish(group.key)
      for id in result.resolvedQuestionIds { hide(id, in: &hiddenQuestions) }
      taughtHere.insert(group.key)
      ruleGroups[result.rule.id] = group
      return AnswerFeedback(
        message: QuestionText.groupFeedback(result, cardCount: group.count, label: label),
        action: .undoRule(id: result.rule.id))
    } catch {
      // The card comes back; the refreshed queue shows what is left of the group.
      rollBack(group.key, in: &hiddenGroups)
      await fail(with: error)
      return nil
    }
  }

  // MARK: - Answering one question

  /// One tap on an option. Nil for "Something else" and a cash count (they need the sheet or the
  /// amount), when the answer failed (see `problem`), or while one is in flight.
  @discardableResult
  public func answer(_ question: QuestionCard, option: QuestionOption) async -> AnswerFeedback? {
    if case .somethingElse = option.action { return nil }
    if QuestionChoices.needsCount(option.action) { return nil }
    return await answerSingle(question, answer: QuestionChoices.singleAnswer(option), label: option.label)
  }

  /// A cash-count question, answered with the counted amount.
  @discardableResult
  public func countCash(_ question: QuestionCard, option: QuestionOption, counted: Money) async -> AnswerFeedback? {
    guard QuestionChoices.needsCount(option.action), counted.minor >= 0 else { return nil }
    let feedback = await answerSingle(
      question, answer: QuestionChoices.singleAnswer(option, countedMinor: counted.minor),
      label: MoneyFormatter.format(counted))
    // A gap was posted: the same Undo as the cash count sheet (void it; the count stays).
    guard let feedback, case .view(let transactionId) = feedback.action else { return feedback }
    return AnswerFeedback(
      message: CashCountWording.undoMessage(counted: counted), action: .voidCount(transactionId: transactionId))
  }

  /// Undo for a count answered here: voids the gap's transaction. Nil when it failed (`problem`).
  @discardableResult
  public func undoCount(transactionId: String) async -> String? {
    do {
      try await api.voidTransaction(id: transactionId, reason: CashCountWording.undoReason)
      return "Count's gap removed"
    } catch {
      await fail(with: error)
      return nil
    }
  }

  /// "Something else" for one question: anywhere, voided too, remembered when `saveAsRule`.
  @discardableResult
  public func answer(_ question: QuestionCard, custom: CustomAnswer, saveAsRule: Bool, label: String) async
    -> AnswerFeedback?
  {
    await answerSingle(question, answer: .custom(custom, saveAsRule: saveAsRule), label: label)
  }

  private func answerSingle(_ question: QuestionCard, answer: QuestionAnswer, label: String) async -> AnswerFeedback? {
    guard begin(question.id, in: &hiddenQuestions) else { return nil }
    do {
      let result = try await api.answerQuestion(id: question.id, answer)
      finish(question.id)
      for id in result.autoResolvedQuestionIds { hide(id, in: &hiddenQuestions) }
      let action: AnswerFeedback.Action =
        if let rule = result.rule {
          .undoRule(id: rule.id)
        } else if let transactionId = result.transactionId {
          .view(transactionId: transactionId)
        } else {
          .none
        }
      return AnswerFeedback(message: QuestionText.singleFeedback(result, label: label), action: action)
    } catch {
      let apiError = Self.apiError(error)
      if apiError.isAnsweredElsewhere {
        // Answered elsewhere: it stays gone.
        finish(question.id)
      } else {
        rollBack(question.id, in: &hiddenQuestions)
      }
      await fail(with: apiError)
      return nil
    }
  }

  // MARK: - Filed from the person's words

  /// A proposal was confirmed in Something else (`ExplainModel`), worked out from the person's words
  /// or a remembered split (`source`, which the snackbar names): the question is answered, so it goes
  /// from the list at once, and the queue is read again for whatever else the proposal settled. Undo
  /// takes it back.
  public func filedFromWords(
    _ question: QuestionCard, confirmed: ConfirmResult, source: ExplainModel.Source
  ) async -> AnswerFeedback {
    hiddenQuestions.insert(question.id)
    finish(question.id)
    await load(limit: lastLimit)
    return AnswerFeedback(
      message: source.filedMessage, action: .undoProposal(id: confirmed.undo.proposalId, version: confirmed.undo.version))
  }

  /// Something else closed while Confirm's answer was lost (whether it was filed is unknown), or
  /// after the remembered split a card offered was refused: the queue is read again and shows what
  /// is left (the same question, or not; the card's offer as the server has it now).
  public func reloadQueue() async {
    await load(limit: lastLimit)
  }

  /// Undoes a confirmed proposal: everything it wrote is taken back, and the server opens its
  /// question again as a fresh one, which the queue read afterwards brings in. Returns what to say,
  /// or nil when it failed (`problem`).
  @discardableResult
  public func undoProposal(id: String, version: Int) async -> String? {
    do {
      let result = try await api.undoProposal(id: id, version: version)
      await load(limit: lastLimit)
      return result.undone ? ExplainModel.undoneMessage : ExplainModel.alreadyUndoneMessage
    } catch {
      await fail(with: error)
      return nil
    }
  }

  // MARK: - Undo

  /// Undoes the rule an answer saved: its group comes back at once, and the queue is read again for
  /// the questions the server raises anew. Returns what to say, or nil when it failed (`problem`).
  @discardableResult
  public func undo(ruleId: String) async -> String? {
    do {
      let result = try await api.undoRule(id: ruleId)
      if let group = ruleGroups.removeValue(forKey: ruleId) {
        hiddenGroups.remove(group.key)
        done[group.key] = nil
        taughtHere.remove(group.key)
      }
      await load(limit: lastLimit)
      return QuestionText.undone(result)
    } catch {
      await fail(with: error)
      return nil
    }
  }

  // MARK: - Overlay

  /// Hides `id` and marks it in flight; false when an answer for it is already in flight.
  private func begin(_ id: String, in hidden: inout Set<String>) -> Bool {
    guard !pending.contains(id) else { return false }
    pending.insert(id)
    hidden.insert(id)
    return true
  }

  private func finish(_ id: String) {
    if linked?.id == id { linked = nil }
    pending.remove(id)
    finished += 1
    done[id] = finished
  }

  /// Hides an id another answer resolved (as finished now).
  private func hide(_ id: String, in hidden: inout Set<String>) {
    if linked?.id == id { linked = nil }
    hidden.insert(id)
    if !pending.contains(id) { done[id] = finished }
  }

  private func rollBack(_ id: String, in hidden: inout Set<String>) {
    pending.remove(id)
    hidden.remove(id)
    done[id] = nil
  }

  /// Records the problem; when retrying cannot help (answered or split elsewhere), reads the queue
  /// again so the screen shows what is left.
  private func fail(with error: any Error) async {
    let apiError = Self.apiError(error)
    problem = apiError
    if !apiError.isRetryable { await load(limit: lastLimit) }
  }

  static func apiError(_ error: any Error) -> APIError {
    (error as? APIError) ?? .server(String(describing: error))
  }
}

private extension APIError {
  /// The question was answered (or resolved) somewhere else first.
  var isAnsweredElsewhere: Bool {
    if case .conflict = self { true } else { false }
  }
}
