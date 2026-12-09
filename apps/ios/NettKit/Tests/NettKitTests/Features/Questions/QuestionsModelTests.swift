import Foundation
import Testing
@testable import NettKit

@Suite("Questions: the shared view model")
@MainActor
struct QuestionsModelTests {
  /// A loaded model over a fresh mock (its own state: no sharing between tests).
  private func loaded() async -> (QuestionsModel, GatedAPI) {
    let api = GatedAPI()
    let model = QuestionsModel(api: api)
    await model.load()
    return (model, api)
  }

  private func best(_ group: QuestionGroup) throws -> QuestionOption {
    try #require(QuestionChoices.groupChoices(group).choices.first)
  }

  // MARK: Reading

  @Test("a read shows groups first, then singles; the badge counts one per group plus one per single")
  func reads() async throws {
    let (model, api) = await loaded()
    let server = try await api.mock.reviewQueue(limit: 50)
    #expect(model.phase == .loaded)
    #expect(model.groups == server.groups && model.singles == server.singles)
    #expect(!model.groups.isEmpty && !model.singles.isEmpty)
    #expect(model.badgeCount == server.groups.count + server.singles.count)
    #expect(model.progress == server.progress && model.showsGroupSection && !model.isAllAnswered)
  }

  @Test("a failed first read says so; a failed later read keeps what is shown")
  func readFails() async {
    let api = GatedAPI()
    let model = QuestionsModel(api: api)
    #expect(model.phase == .idle && model.badgeCount == 0 && !model.isAllAnswered)
    await api.fail(.reviewQueue, with: .offline)
    await model.load()
    #expect(model.phase == .failed(.offline) && model.queue == nil)
    await model.load()
    let shown = model.groups
    await api.fail(.reviewQueue, with: .server("x"))
    await model.load()
    #expect(model.phase == .failed(.server("x")) && model.groups == shown)
  }

  // MARK: Groups

  @Test("group AI data is optional and its provenance leaves the group filing action alone")
  func groupAIIsAdditive() throws {
    let original = try #require(SampleData.reviewQueue.groups.first)
    func roundTrip(_ group: QuestionGroup) throws -> QuestionGroup {
      try JSONDecoder.nett.decode(QuestionGroup.self, from: JSONEncoder.nett.encode(group))
    }
    let legacy = try roundTrip(original)
    #expect(legacy.ai == nil)
    #expect(QuestionChoices.groupReviewTitle(legacy, disclosureApproved: false) == nil)
    #expect(QuestionChoices.groupReviewTitle(legacy, disclosureApproved: true) == "Review one payment")

    let option = try best(legacy)
    var group = legacy
    group.ai = QuestionAIFields(provenance: .suggested, preselectedOptionId: option.id, proposal: nil)
    let decoded = try roundTrip(group)
    #expect(decoded.ai == group.ai)
    #expect(QuestionChoices.groupProvenanceLabel(decoded, optionId: option.id) == "Suggested")
    #expect(QuestionChoices.groupProvenanceLabel(decoded, optionId: "stale-option") == nil)
    #expect(QuestionChoices.groupAnswer(decoded, option: option) == QuestionChoices.groupAnswer(legacy, option: option))
  }

  @Test("reviewing one grouped payment fetches the representative and sends no group answer")
  func reviewRepresentative() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let target = try #require(await model.reviewOnePayment(group))
    guard case .question(let card) = target.subject else {
      Issue.record("the review must address one payment")
      return
    }
    #expect(card.id == group.representativeQuestionId)
    #expect(!target.alwaysRule)
    #expect(model.groups.contains(group))
    #expect(await api.calls.filter { $0 == .question }.count == 1)
    #expect(await api.groupInputs.isEmpty)
  }

  @Test("a grouped remembered split opens the fresh preview for one payment only")
  func reviewGroupMemory() async throws {
    let (model, api) = await loaded()
    var group = try #require(model.groups.first)
    let remembered = try await api.mock.rememberSplit(forQuestion: group.representativeQuestionId)
    group.ai = QuestionAIFields(provenance: .none, preselectedOptionId: nil, proposal: remembered)
    #expect(QuestionChoices.groupReviewTitle(group, disclosureApproved: false) == "Review remembered split")

    let target = try #require(await model.reviewOnePayment(group))
    let prefill = try #require(target.prefill)
    #expect(prefill == remembered)
    let explanation = ExplainModel(api: api, questionId: group.representativeQuestionId, remembered: prefill)
    #expect(explanation.canConfirm)
    #expect(await api.calls.filter { $0 == .confirm }.isEmpty, "opening the sheet makes no write")

    let result = try #require(await explanation.confirm())
    #expect(result.proposalId == remembered.proposalId)
    #expect(await api.groupInputs.isEmpty)
  }

  @Test("one tap: the card goes at once, the action is sent as custom, and the snackbar offers Undo")
  func answerGroup() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let option = try best(group)
    let badge = model.badgeCount
    await api.hold(.answerGroup)
    let answer = Task { await model.answer(group, option: option) }
    await api.arrived(.answerGroup)
    // Optimistic: gone and counted as taught while in flight, buttons disabled.
    #expect(!model.groups.contains { $0.key == group.key })
    #expect(model.isPending(group.key) && model.badgeCount == badge - 1)
    let server = try #require(model.queue?.progress)
    #expect(model.progress == ReviewProgress(taught: server.taught + 1, total: server.total))
    await api.release(.answerGroup)
    let feedback = try #require(await answer.value)
    #expect(feedback.message == "Filed \(group.count) as \(option.label) · Saved as a rule")
    guard case .undoRule(let ruleId) = feedback.action else {
      Issue.record("expected Undo, got \(feedback.action)")
      return
    }
    #expect(!ruleId.isEmpty && !model.isPending(group.key))
    let sent = try #require(await api.groupInputs.last)
    guard case .classify(let classification) = option.action else {
      Issue.record("not a filing option")
      return
    }
    #expect(sent == AnswerGroupInput(groupKey: group.key, answer: .custom(.classify(classification))))
  }

  @Test("a failed group answer brings the card back and says why; offline does not re-read")
  func groupRollback() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    await api.fail(.answerGroup, with: .offline)
    let feedback = await model.answer(group, option: try best(group))
    #expect(feedback == nil)
    #expect(model.groups.first?.key == group.key && model.problem == .offline && !model.isPending(group.key))
    #expect(await api.calls.filter { $0 == .reviewQueue }.count == 1)
    model.clearProblem()
    #expect(model.problem == nil)
  }

  @Test("a group changed elsewhere comes back calmly and the queue is read again")
  func groupChangedElsewhere() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    await api.fail(.answerGroup, with: .notFound("That group is no longer open."))
    #expect(await model.answer(group, option: try best(group)) == nil)
    #expect(model.problem == .notFound("That group is no longer open."))
    #expect(await api.calls.suffix(2) == [.answerGroup, .reviewQueue])
    #expect(model.groups.contains { $0.key == group.key })
  }

  @Test("Undo brings the group back at once, with its count, and says how many went back")
  func undoGroup() async throws {
    let (model, _) = await loaded()
    let group = try #require(model.groups.first)
    let before = model.progress
    let feedback = try #require(await model.answer(group, option: try best(group)))
    await model.load()
    #expect(!model.groups.contains { $0.key == group.key })
    guard case .undoRule(let ruleId) = feedback.action else { return }
    let message = await model.undo(ruleId: ruleId)
    #expect(message == "Rule removed. \(group.count) transactions are back in Questions.")
    #expect(model.groups.first { $0.key == group.key }?.count == group.count)
    #expect(model.progress == before)
  }

  @Test("a failed Undo says so and changes nothing")
  func undoFails() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let feedback = try #require(await model.answer(group, option: try best(group)))
    guard case .undoRule(let ruleId) = feedback.action else { return }
    await api.fail(.undoRule, with: .offline)
    #expect(await model.undo(ruleId: ruleId) == nil)
    #expect(model.problem == .offline && !model.groups.contains { $0.key == group.key })
  }

  @Test("Something else files a group under any place, as a custom answer with the rule saved")
  func groupSomethingElse() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let feedback = try #require(
      await model.answer(group, classification: .categorize(categoryId: SampleData.Ids.health), label: "Health"))
    #expect(feedback.message.hasPrefix("Filed \(group.count) as Health · Saved as a rule"))
    #expect(await api.groupInputs.last?.answer == .custom(.classify(.categorize(categoryId: SampleData.Ids.health))))
  }

  @Test("an option that cannot file a group sends nothing")
  func groupNonFiling() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let keep = QuestionOption(id: "z", label: "Keep", action: .keep, rulable: false)
    #expect(await model.answer(group, option: keep) == nil)
    #expect(await api.groupInputs.isEmpty && model.groups.first?.key == group.key)
  }

  @Test("a second tap while the first is in flight is ignored")
  func doubleTap() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    let option = try best(group)
    await api.hold(.answerGroup)
    let first = Task { await model.answer(group, option: option) }
    await api.arrived(.answerGroup)
    #expect(await model.answer(group, option: option) == nil)
    await api.release(.answerGroup)
    #expect(await first.value != nil)
    #expect(await api.groupInputs.count == 1)
  }

  // MARK: Races and progress

  @Test("a read that began before an answer finished cannot bring the card back; a later read is the truth")
  func staleRead() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    await api.hold(.reviewQueue)
    let staleRead = Task { await model.load() }
    await api.arrived(.reviewQueue)
    _ = try #require(await model.answer(group, option: try best(group)))
    await api.release(.reviewQueue)
    await staleRead.value
    #expect(model.queue?.groups.contains { $0.key == group.key } == true)  // the stale read lists it
    #expect(!model.groups.contains { $0.key == group.key })  // but it stays answered here
    await model.load()
    #expect(!model.groups.contains { $0.key == group.key })
    #expect(model.queue?.groups.contains { $0.key == group.key } == false)
  }

  @Test("an older read that lands after a newer one is dropped")
  func outOfOrderReads() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first)
    await api.hold(.reviewQueue)
    let older = Task { await model.load() }
    await api.arrived(.reviewQueue)
    _ = try #require(await model.answer(group, option: try best(group)))
    await model.load()  // newer, after the answer
    let newer = model.queue
    await api.release(.reviewQueue)
    await older.value
    #expect(model.queue == newer)
  }

  @Test("after the last group, progress stays at all taught through the refresh, and the section stays")
  func progressStays() async throws {
    let (model, _) = await loaded()
    let total = try #require(model.progress?.total)
    while let group = model.groups.first {
      _ = try #require(await model.answer(group, option: try best(group)))
    }
    await model.load()
    #expect(model.queue?.progress == nil)
    #expect(model.progress == ReviewProgress(taught: total, total: total))
    #expect(model.showsGroupSection && model.groups.isEmpty)
    await model.load()
    #expect(model.progress == ReviewProgress(taught: total, total: total))
  }

  @Test("with nothing answered here and no groups, there is no progress and no section")
  func noProgress() async throws {
    let (model, api) = await loaded()
    // Answer every group straight on the server (another device), then read.
    for group in try await api.mock.reviewQueue(limit: 50).groups {
      let input = try #require(QuestionChoices.groupAnswer(group, option: try best(group)))
      _ = try await api.mock.answerGroup(input)
    }
    await model.load()
    #expect(model.progress == nil && !model.showsGroupSection)
  }

  // MARK: One at a time

  @Test("a single's best guess files it, saves the rule and offers Undo; Undo re-reads the queue")
  func singleWithRule() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { QuestionChoices.swipeAnswer($0)?.rulable == true })
    let option = try #require(QuestionChoices.swipeAnswer(question))
    let badge = model.badgeCount
    let feedback = try #require(await model.answer(question, option: option))
    #expect(feedback.message.hasPrefix("Filed as \(option.label) · Saved as a rule"))
    #expect(!model.singles.contains { $0.id == question.id } && model.badgeCount <= badge - 1)
    let sent = try #require(await api.answers.last)
    #expect(sent.id == question.id && sent.answer == .option(id: option.id, saveAsRule: true, cashCountedMinor: nil))
    guard case .undoRule(let ruleId) = feedback.action else {
      Issue.record("expected Undo")
      return
    }
    let readsBefore = await api.calls.filter { $0 == .reviewQueue }.count
    #expect(await model.undo(ruleId: ruleId) != nil)
    #expect(await api.calls.filter { $0 == .reviewQueue }.count == readsBefore + 1)
  }

  @Test("a single without a rule offers View when it names a transaction, else just confirms")
  func singleWithoutRule() async throws {
    let (model, _) = await loaded()
    let savings = try #require(model.singles.first { $0.kind == .savingsTransfer })
    let skip = try #require(savings.options.first { if case .skipSavings = $0.action { true } else { false } })
    let feedback = try #require(await model.answer(savings, option: skip))
    #expect(feedback.message == "Answered: \(skip.label)")
    switch feedback.action {
    case .view, .none: break
    case .undoRule, .voidCount, .undoProposal: Issue.record("no rule was saved, no count posted, nothing proposed")
    }
  }

  @Test("filed from the person's words: the question goes at once with Undo, and Undo brings a fresh one back")
  func filedFromWords() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { $0.transaction != nil })
    let proposal = try await api.explainQuestion(id: question.id, ExplainInput(text: "Split it"))
    let confirmed = try await api.confirmProposal(id: proposal.proposalId, version: proposal.version)
    let feedback = await model.filedFromWords(question, confirmed: confirmed, source: .words)
    #expect(feedback.message == ExplainModel.filedMessage)
    #expect(feedback.action == .undoProposal(id: proposal.proposalId, version: proposal.version))
    #expect(!model.singles.contains { $0.id == question.id })
    #expect(await model.undoProposal(id: proposal.proposalId, version: proposal.version) == ExplainModel.undoneMessage)
    #expect(model.singles.contains { $0.transaction?.id == question.transaction?.id && $0.id != question.id })
    #expect(await model.undoProposal(id: proposal.proposalId, version: proposal.version) == ExplainModel.alreadyUndoneMessage)
  }

  @Test("filed from the person's words: the question goes even when the list can't be read again")
  func filedFromWordsOffline() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { $0.transaction != nil })
    let proposal = try await api.explainQuestion(id: question.id, ExplainInput(text: "Split it"))
    let confirmed = try await api.confirmProposal(id: proposal.proposalId, version: proposal.version)
    await api.fail(.reviewQueue, with: .offline)
    _ = await model.filedFromWords(question, confirmed: confirmed, source: .words)
    #expect(!model.singles.contains { $0.id == question.id })
  }

  @Test("closed while Confirm's answer was lost: the list is read again and shows what is left")
  func reloadQueue() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { $0.transaction != nil })
    let proposal = try await api.explainQuestion(id: question.id, ExplainInput(text: "Split it"))
    // Filed on the server; the screen never heard the answer.
    _ = try await api.confirmProposal(id: proposal.proposalId, version: proposal.version)
    #expect(model.singles.contains { $0.id == question.id }, "the screen hasn't heard yet")
    await model.reloadQueue()
    #expect(!model.singles.contains { $0.id == question.id })
  }

  @Test("a failed single comes back; answered elsewhere it stays gone")
  func singleFailures() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { QuestionChoices.swipeAnswer($0) != nil })
    let option = try #require(QuestionChoices.swipeAnswer(question))
    await api.fail(.answerQuestion, with: .offline)
    #expect(await model.answer(question, option: option) == nil)
    #expect(model.singles.contains { $0.id == question.id } && model.problem == .offline)
    await api.fail(.answerQuestion, with: .conflict("Already answered."))
    #expect(await model.answer(question, option: option) == nil)
    #expect(model.problem == .conflict("Already answered."))
    // The re-read after the conflict still lists it (the mock never answered it): the truth shows.
    #expect(model.singles.contains { $0.id == question.id })
  }

  @Test("Something else and counts are not one-tap answers")
  func notOneTap() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first)
    let other = QuestionOption(id: "other", label: "Something else", action: .somethingElse, rulable: false)
    let count = QuestionOption(id: "a", label: "Count my cash", action: .cashCount, rulable: false)
    #expect(await model.answer(question, option: other) == nil)
    #expect(await model.answer(question, option: count) == nil)
    #expect(await api.answers.isEmpty)
  }

  @Test("a cash count is answered with the counted amount")
  func cashCount() async throws {
    let (model, api) = await loaded()
    let question = try #require(model.singles.first { $0.kind == .cashCount })
    let option = try #require(question.options.first { QuestionChoices.needsCount($0.action) })
    let expected = try #require(try await api.mock.accounts().accounts.first { $0.id == SampleData.Ids.cash }?.balances.first)
    let counted = Today.lkr(expected.minor - 50_000)
    let feedback = try #require(await model.countCash(question, option: option, counted: counted))
    #expect(feedback.message == "Counted \(MoneyFormatter.format(counted)) · Undo keeps the count in history")
    guard case .voidCount(let gapId) = feedback.action else {
      Issue.record("a gap was posted: Undo voids it, got \(feedback.action)")
      return
    }
    #expect(await api.answers.last?.answer == .option(id: option.id, saveAsRule: nil, cashCountedMinor: counted.minor))
    #expect(await model.undoCount(transactionId: gapId) != nil)
    #expect(try await api.mock.transaction(id: gapId).state == .void)
    #expect(!model.singles.contains { $0.id == question.id })
    let keep = QuestionOption(id: "k", label: "Keep", action: .keep, rulable: false)
    #expect(await model.countCash(question, option: keep, counted: Today.lkr(1)) == nil)
    #expect(await model.countCash(question, option: option, counted: Today.lkr(-1)) == nil)
  }

  @Test("Something else for a single: a custom answer, remembered only when asked")
  func singleCustom() async throws {
    let (model, api) = await loaded()
    let question = try #require(
      model.singles.first { $0.options.contains { QuestionChoices.filingClassification($0.action) != nil } })
    _ = try #require(
      await model.answer(question, custom: .classify(.categorize(categoryId: SampleData.Ids.gifts)), saveAsRule: false, label: "Gifts"))
    #expect(await api.answers.last?.answer == .custom(.classify(.categorize(categoryId: SampleData.Ids.gifts)), saveAsRule: false))
  }

  // MARK: Links

  @Test("a link lands on the single, or on the group it represents, case-insensitively")
  func locate() async throws {
    let (model, api) = await loaded()
    let single = try #require(model.singles.last)
    #expect(await model.locate(single.id.uppercased()) == .single(id: single.id))
    let group = try #require(model.groups.first)
    #expect(await model.locate(group.representativeQuestionId) == .group(key: group.key))
    #expect(!(await api.calls.contains(.question)), "listed: no extra read")
  }

  @Test("a group's member is read on its own, shown first, and goes once answered")
  func locateMember() async throws {
    let (model, api) = await loaded()
    let group = try #require(model.groups.first { $0.count > 1 })
    let open = try await api.mock.reviewQueue(limit: 200)
    let listed = Set(open.singles.map(\.id) + open.groups.map(\.representativeQuestionId))
    let member = try #require(await api.mock.openQuestionIds().first { !listed.contains($0) })
    #expect(await model.locate(member) == .single(id: member), "group \(group.key)")
    #expect(model.singles.first?.id == member)
    let card = try #require(model.singles.first)
    let option = try #require(QuestionChoices.singleChoices(card).choices.first)
    _ = try #require(await model.answer(card, option: option))
    #expect(!model.singles.contains { $0.id == member })
  }

  @Test("a closed question says so; an unreadable one says why; an unread queue lands nowhere")
  func locateMissed() async throws {
    let (model, api) = await loaded()
    #expect(await model.locate("e1000000-0000-4000-8000-00000000dead") == .missed(message: QuestionText.linkClosed))
    #expect(QuestionText.linkClosed == "This question is no longer open.")
    await api.fail(.question, with: .offline)
    #expect(
      await model.locate("e1000000-0000-4000-8000-00000000beef") == .unreadable(message: QuestionText.linkUnreadable),
      "a problem, not a closed question: the screen shows a warning and Try again")

    let unread = GatedAPI()
    let fresh = QuestionsModel(api: unread)
    await unread.fail(.reviewQueue, with: .offline)
    #expect(await fresh.locate("anything") == nil)
  }

  @Test("Try again on an unreadable link reads the question again and lands on it")
  func locateRetry() async throws {
    let (model, api) = await loaded()
    let open = try await api.mock.reviewQueue(limit: 200)
    let listed = Set(open.singles.map(\.id) + open.groups.map(\.representativeQuestionId))
    let member = try #require(await api.mock.openQuestionIds().first { !listed.contains($0) })
    await api.fail(.question, with: .offline)
    #expect(await model.locate(member) == .unreadable(message: QuestionText.linkUnreadable))
    #expect(await model.locate(member) == .single(id: member))
  }
}
