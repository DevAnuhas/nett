import Foundation
import Observation

/// "Something else" in the person's own words (docs/ai.md §5, D-117), for one question about a
/// payment: write what happened, "Working it out…" with Cancel, then the exact preview to confirm,
/// or a follow-up to answer. When the AI can't help (off, an outage, words it couldn't use) the
/// words stay and the question's normal options are the way forward. After Confirm, the offer to
/// remember. Nothing reaches the ledger before Confirm. Draft words for the owner
/// (docs/ios/DECISIONS-FOR-OWNER.md, "Proposed in the build").
@MainActor
@Observable
public final class ExplainModel {
  public enum Phase: Equatable, Sendable {
    /// Writing (or rewriting) what happened.
    case writing
    /// Asked; "Working it out…" with Cancel.
    case working
    /// The exact preview: Confirm when it can be confirmed, or a follow-up to answer first.
    case proposal(ExplainResult)
    /// Confirming the preview.
    case confirming(ExplainResult)
    /// Written. The offer to remember, when there is one.
    case confirmed(ConfirmResult, offer: RememberOffer?)
    /// Remembering the offer.
    case remembering(ConfirmResult, offer: RememberOffer)
  }

  // MARK: Words (proposed, for the owner)

  public static let prompt = "Tell Nett what happened"
  public static let placeholder = "For example: split with Ama and Kamal, Ama paid me back"
  public static let explainLabel = "Work it out"
  public static let workingLabel = "Working it out…"
  public static let cancelLabel = "Cancel"
  public static let previewTitle = "Nett will file this"
  public static let confirmLabel = "Confirm"
  public static let answerLabel = "Answer"
  public static let rewriteLabel = "Write it another way"
  public static let notUnderstood = "Nett couldn’t work that out. Write it another way, or choose an answer below."
  public static let movedOn = "This changed since you saw it. Work it out again."
  public static let rememberQuestion = "Remember this for next time?"
  public static let rememberLabel = "Remember"
  public static let notNowLabel = "Not now"
  public static let filedMessage = "Filed from what you wrote"
  public static let undoneMessage = "Undone: the question is back"
  public static let alreadyUndoneMessage = "Already undone"
  public static let maxCharacters = 1_000

  public var text = ""
  /// The answer to a follow-up.
  public var answerText = ""
  public private(set) var phase: Phase = .writing
  /// Why the last step didn't go through, in words (the words written stay).
  public private(set) var notice: String?
  /// The fact Remember saved.
  public private(set) var remembered: MemoryFact?

  private let api: any NettAPI
  private let questionId: String
  private var task: Task<Void, Never>?

  public init(api: any NettAPI, questionId: String) {
    self.api = api
    self.questionId = questionId
  }

  /// The words as sent: trimmed, 1-1,000 characters.
  public static func words(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return (1...maxCharacters).contains(trimmed.count) ? trimmed : nil
  }

  public var canExplain: Bool { phase == .writing && Self.words(text) != nil }

  public var canAnswer: Bool {
    guard case .proposal(let result) = phase, result.followUp != nil else { return false }
    return Self.words(answerText) != nil
  }

  public var canConfirm: Bool {
    guard case .proposal(let result) = phase else { return false }
    return result.isConfirmable
  }

  public var isWorking: Bool { phase == .working }

  public var isConfirming: Bool {
    if case .confirming = phase { true } else { false }
  }

  public var isRemembering: Bool {
    if case .remembering = phase { true } else { false }
  }

  /// What Confirm wrote, once it has: closing the sheet then must still hand it back (for Undo).
  public var confirmed: ConfirmResult? {
    switch phase {
    case .confirmed(let result, _), .remembering(let result, _): result
    default: nil
    }
  }

  /// Confirming or past it: the sheet must not be swiped away without handing the result back.
  public var holdsSheet: Bool { isConfirming || confirmed != nil }

  // MARK: Asking

  /// "Work it out".
  public func explain() {
    guard canExplain, let words = Self.words(text) else { return }
    ask { [api, questionId] in try await api.explainQuestion(id: questionId, ExplainInput(text: words)) }
  }

  /// "Answer", under a follow-up.
  public func answer() {
    guard canAnswer, case .proposal(let result) = phase, let words = Self.words(answerText) else { return }
    ask { [api] in try await api.answerProposal(id: result.proposalId, ExplainInput(text: words)) }
  }

  /// Cancel while working: back to the words, nothing kept.
  public func cancel() {
    guard phase == .working else { return }
    task?.cancel()
    task = nil
    phase = .writing
  }

  /// Back to the words from a preview ("Work it out again"), keeping them.
  public func rewrite() {
    guard case .proposal = phase else { return }
    phase = .writing
  }

  /// The call runs in a task Cancel can stop; its answer is applied only if it is still awaited.
  private func ask(_ call: @escaping @Sendable () async throws -> ExplainResult) {
    notice = nil
    phase = .working
    task = Task { [weak self] in
      do {
        let result = try await call()
        guard let self, !Task.isCancelled, self.phase == .working else { return }
        self.received(result)
      } catch {
        guard let self, !Task.isCancelled, self.phase == .working else { return }
        self.failed(error)
      }
    }
  }

  private func received(_ result: ExplainResult) {
    task = nil
    answerText = ""
    guard result.understood || result.followUp != nil else {
      notice = Self.notUnderstood
      phase = .writing
      return
    }
    phase = .proposal(result)
  }

  /// The AI's refusals and every failure keep the words: the notice says why, and the question's
  /// normal options are still there.
  private func failed(_ error: any Error) {
    task = nil
    if error is CancellationError {
      phase = .writing
      return
    }
    notice = QuestionsModel.apiError(error).userMessage
    phase = .writing
  }

  // MARK: Confirm, then Remember

  /// "Confirm": the version the preview showed. A preview that moved on goes back to the words.
  public func confirm() async -> ConfirmResult? {
    guard canConfirm, case .proposal(let result) = phase else { return nil }
    notice = nil
    phase = .confirming(result)
    do {
      let confirmed = try await api.confirmProposal(id: result.proposalId, version: result.version)
      phase = .confirmed(confirmed, offer: result.remember)
      return confirmed
    } catch {
      let apiError = QuestionsModel.apiError(error)
      switch apiError {
      case .proposalRefused(.movedOn, _), .proposalRefused(.stale, _), .notFound:
        notice = Self.movedOn
        phase = .writing
      default:
        notice = apiError.userMessage
        phase = .proposal(result)
      }
      return nil
    }
  }

  /// "Not now" on the offer to remember: done, nothing saved.
  public func declineRemember() {
    guard case .confirmed(let confirmed, _?) = phase else { return }
    phase = .confirmed(confirmed, offer: nil)
  }

  /// "Remember". Done either way; a refusal only says so.
  public func remember() async {
    guard case .confirmed(let confirmed, let offer?) = phase else { return }
    phase = .remembering(confirmed, offer: offer)
    do {
      remembered = try await api.rememberProposal(id: confirmed.proposalId)
    } catch {
      notice = QuestionsModel.apiError(error).userMessage
    }
    phase = .confirmed(confirmed, offer: nil)
  }
}
