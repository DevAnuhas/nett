import NettKit
import SwiftUI

/// The sheets and dialogs an answer can need before it is sent, for one screen.
@MainActor
@Observable
final class QuestionFlow {
  /// A question and the option that needs more than a tap (a void to confirm, a count to type).
  struct Step: Identifiable, Sendable {
    let question: QuestionCard
    let option: QuestionOption
    var id: String { "\(question.id)/\(option.id)" }
  }

  /// "Something else" is open for this question or group.
  var picker: PickerTarget?
  /// A void waiting for its confirmation (irreversible from the app, trust rule 3).
  var voiding: Step?
  /// A cash count waiting for its amount.
  var counting: Step?
  /// Bumped on every successful answer: the success haptic.
  var succeeded = 0
}

/// What a tap on a question does, the same on Home and Questions: one tap answers; "Something
/// else", a void and a cash count first open their sheet or confirmation.
@MainActor
struct QuestionActions {
  let model: QuestionsModel
  let flow: QuestionFlow
  let undo: UndoCenter
  let router: Router

  // MARK: Groups

  func choose(_ group: QuestionGroup, _ option: QuestionOption) {
    Task { present(await model.answer(group, option: option)) }
  }

  func somethingElse(_ group: QuestionGroup) {
    flow.picker = .group(group)
  }

  func reviewOnePayment(_ group: QuestionGroup) {
    Task {
      guard let target = await model.reviewOnePayment(group), flow.picker == nil else { return }
      flow.picker = target
    }
  }

  // MARK: One at a time

  func choose(_ question: QuestionCard, _ option: QuestionOption) {
    if case .somethingElse = option.action {
      flow.picker = .question(question)
    } else if QuestionChoices.needsCount(option.action) {
      flow.counting = QuestionFlow.Step(question: question, option: option)
    } else if QuestionChoices.isDestructive(option.action) {
      flow.voiding = QuestionFlow.Step(question: question, option: option)
    } else {
      Task { present(await model.answer(question, option: option)) }
    }
  }

  /// "Use this" on a remembered split: Something else, opened on its preview to confirm.
  func useRemembered(_ question: QuestionCard) {
    flow.picker = .remembered(question)
  }

  func somethingElse(_ question: QuestionCard) {
    flow.picker = .question(question)
  }

  func confirmVoid(_ step: QuestionFlow.Step) {
    flow.voiding = nil
    Task { present(await model.answer(step.question, option: step.option)) }
  }

  func count(_ step: QuestionFlow.Step, counted: Money) {
    flow.counting = nil
    Task { present(await model.countCash(step.question, option: step.option, counted: counted)) }
  }

  func viewTransaction(_ question: QuestionCard) {
    guard let id = question.transaction?.id else { return }
    router.open(.transaction(id: id))
  }

  // MARK: Something else

  func file(_ target: PickerTarget, _ answer: SomethingElseAnswer) {
    flow.picker = nil
    switch (target.subject, answer) {
    case (.group(let group), .place(let tab, let place, _)):
      guard let classification = tab.classification(place.id) else { return }
      Task { present(await model.answer(group, classification: classification, label: place.name)) }
    case (.group, _):
      return  // a group is only filed where a rule can follow (the sheet offers nothing else)
    case (.question(let question), .explained(let confirmed, let source)):
      // Already written by Confirm in the sheet: the list catches up, and Undo takes it back.
      Task { present(await model.filedFromWords(question, confirmed: confirmed, source: source)) }
    case (.question, .unconfirmed), (.question, .outOfDate):
      // Confirm's answer was lost (whether it was filed is unknown), or the remembered split the card
      // offered was refused: either way the list is read again.
      Task { await model.reloadQueue() }
    case (.question(let question), .place(let tab, let place, let remember)):
      guard let classification = tab.classification(place.id) else { return }
      Task {
        present(await model.answer(question, custom: .classify(classification), saveAsRule: remember, label: place.name))
      }
    case (.question(let question), .assetSale):
      Task {
        present(await model.answer(question, custom: .assetSale, saveAsRule: false, label: AssetSaleChoice.label))
      }
    case (.question(let question), .void(let reason)):
      Task {
        present(await model.answer(question, custom: .void(reason: reason.reason), saveAsRule: false, label: reason.label))
      }
    }
  }

  // MARK: Feedback

  /// The snackbar with Undo (≥ 8 s, trust rule 2) or View, and the success haptic. A failure is the
  /// model's `problem`, shown as an alert by `questionFlows`.
  private func present(_ feedback: AnswerFeedback?) {
    guard let feedback else { return }
    flow.succeeded += 1
    switch feedback.action {
    case .undoRule(let ruleId):
      undo.show(feedback.message) { [model] in
        if let said = await model.undo(ruleId: ruleId) {
          AccessibilityNotification.Announcement(said).post()
        }
      }
    case .view(let transactionId):
      undo.show(feedback.message, actionLabel: "View") { [router] in
        router.open(.transaction(id: transactionId))
      }
    case .voidCount(let transactionId):
      undo.show(feedback.message) { [model] in
        if let said = await model.undoCount(transactionId: transactionId) {
          AccessibilityNotification.Announcement(said).post()
        }
      }
    case .undoProposal(let id, let version):
      undo.show(feedback.message) { [model] in
        if let said = await model.undoProposal(id: id, version: version) {
          AccessibilityNotification.Announcement(said).post()
        }
      }
    case .none:
      undo.notify(feedback.message)
    }
  }
}

extension View {
  /// Everything an answer can open on this screen: "Something else", the void confirmation, the
  /// cash count, the problem alert, and the success haptic.
  func questionFlows(_ actions: QuestionActions) -> some View {
    modifier(QuestionFlows(actions: actions))
  }
}

private struct QuestionFlows: ViewModifier {
  let actions: QuestionActions

  func body(content: Content) -> some View {
    @Bindable var flow = actions.flow
    content
      .nettSheet(item: $flow.picker) { target in
        SomethingElseSheet(target: target) { answer in actions.file(target, answer) }
      }
      .nettSheet(item: $flow.counting) { step in
        QuestionCashCountSheet(step: step) { counted in actions.count(step, counted: counted) }
      }
      .voidConfirmation($flow.voiding, question: { $0.question }) { step in actions.confirmVoid(step) }
      .questionsProblemAlert(actions.model)
      .sensoryFeedback(.success, trigger: flow.succeeded)
  }
}

extension View {
  /// The one confirmation before a void in Questions, whichever way it was reached: a card's answer
  /// (its label may name another payment, a candidate match) or Something else's "Void it" (which
  /// used to void at once). "Void this payment?", the question's own payment named with what voiding
  /// does, and "Void this payment" in red (trust rule 3; a void can't be undone from the app).
  /// `item` is what waits to be voided, `question` the question whose payment it is.
  func voidConfirmation<Item: Sendable>(
    _ item: Binding<Item?>, question: @escaping (Item) -> QuestionCard?, confirm: @escaping (Item) -> Void
  ) -> some View {
    self.confirmationDialog(
      VoidReason.confirmTitle,
      isPresented: Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } }),
      titleVisibility: .visible, presenting: item.wrappedValue
    ) { shown in
      Button(VoidReason.confirmButton, role: .destructive) { confirm(shown) }
      Button(VoidReason.keepButton, role: .cancel) { item.wrappedValue = nil }
    } message: { shown in
      Text(
        question(shown).map { VoidReason.confirmMessage($0, today: LocalDate(containing: .now, in: .current)) }
          ?? VoidReason.consequence)
    }
  }
}
