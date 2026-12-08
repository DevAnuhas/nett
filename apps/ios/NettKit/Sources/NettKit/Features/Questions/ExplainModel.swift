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
    /// Confirm's answer was lost (no connection, too slow, a server error): it may have been filed.
    /// Confirm again files it once at most (the server answers a repeat with what it stored).
    case unconfirmed(ExplainResult)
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
  /// The sheet's close once Confirm has filed it (closing keeps the filing, so never "Cancel").
  public static let doneLabel = "Done"
  /// The sheet's close when Confirm's answer was lost (it may have filed it).
  public static let closeLabel = "Close"
  public static let previewTitle = "Nett will file this"
  /// Above a remembered split's preview: where it came from (the card's panel and the sheet's
  /// heading).
  public static let rememberedTitle = "From what Nett remembers"
  /// On a card with a remembered split: opens it, ready to confirm.
  public static let useRememberedLabel = "Use this"
  /// The card's menu and VoiceOver action for a remembered split: a verb, like every action.
  public static let useRememberedAction = "Use what Nett remembers"
  /// After Confirm on a remembered split (the sheet and the snackbar).
  public static let rememberedFiledMessage = "Filed from what Nett remembers"
  /// A remembered split that changed before Confirm: there are no words to work out again.
  public static let rememberedMovedOn = "This changed since Nett remembered it. Write what happened, or choose an answer below."
  public static let confirmLabel = "Confirm"
  public static let answerLabel = "Answer"
  public static let rewriteLabel = "Write it another way"
  public static let notUnderstood = "Nett couldn’t work that out. Write it another way, or choose an answer below."
  public static let movedOn = "This changed since you saw it. Work it out again."
  public static let couldNotConfirm =
    "Nett couldn’t confirm whether this was filed. Confirm again: it won’t be filed twice."
  public static let tooLong = "Keep it to 1,000 characters."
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
  /// The preview an Answer was asked from, for cancellation or a retryable failure.
  private var askedFrom: ExplainResult?
  /// What Confirm wrote has been handed back to the screen (once only).
  private var handedBack = false
  /// The remembered split the sheet opened on ("Use this" on a card): its proposal and fact. The
  /// fact is shown only while that proposal is the one on screen (`source`).
  private let rememberedSplit: (proposalId: String, fact: String)?
  /// The remembered split was refused (it moved on or went stale): the card that offered it is out
  /// of date, so closing has the screen read the list again.
  private var rememberedRefused = false

  public init(api: any NettAPI, questionId: String) {
    self.api = api
    self.questionId = questionId
    rememberedSplit = nil
  }

  /// Opens on a remembered split's preview, ready to confirm like any proposal (docs/ai.md §7): it
  /// pre-fills, never files by itself. "Write it another way" goes to the words.
  public init(api: any NettAPI, questionId: String, remembered proposal: RememberedSplitProposal) {
    self.api = api
    self.questionId = questionId
    rememberedSplit = (proposal.proposalId, proposal.fact)
    phase = .proposal(
      ExplainResult(
        proposalId: proposal.proposalId, version: proposal.version, preview: proposal.preview, understood: true,
        followUp: nil, remember: nil))
  }

  /// The words as sent: trimmed, 1-1,000 characters.
  public static func words(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return (1...maxCharacters).contains(trimmed.utf16.count) ? trimmed : nil
  }

  public var canExplain: Bool { phase == .writing && Self.words(text) != nil }

  /// Over the limit: why Work it out is off.
  public var isTooLong: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count > Self.maxCharacters }

  public var canAnswer: Bool {
    guard case .proposal(let result) = phase, result.followUp != nil else { return false }
    return Self.words(answerText) != nil
  }

  public var canConfirm: Bool {
    switch phase {
    case .proposal(let result): result.isConfirmable
    case .unconfirmed: true
    default: false
    }
  }

  public var isWorking: Bool { phase == .working }

  public var isConfirming: Bool {
    if case .confirming = phase { true } else { false }
  }

  public var isUnconfirmed: Bool {
    if case .unconfirmed = phase { true } else { false }
  }

  public var isRemembering: Bool {
    if case .remembering = phase { true } else { false }
  }

  /// What Confirm wrote, once it has.
  public var confirmed: ConfirmResult? {
    switch phase {
    case .confirmed(let result, _), .remembering(let result, _): result
    default: nil
    }
  }

  /// Where the proposal on screen came from: the person's words, or a remembered split.
  public enum Source: Equatable, Sendable {
    case words
    case memory(fact: String)

    /// What the sheet and the snackbar say once it is filed.
    @MainActor public var filedMessage: String {
      switch self {
      case .words: ExplainModel.filedMessage
      case .memory: ExplainModel.rememberedFiledMessage
      }
    }
  }

  /// The proposal on screen: previewed, confirming, perhaps filed, or filed. Nil while writing or
  /// working.
  private var shownProposalId: String? {
    switch phase {
    case .proposal(let result), .confirming(let result), .unconfirmed(let result): result.proposalId
    case .confirmed(let result, _), .remembering(let result, _): result.proposalId
    case .writing, .working: nil
    }
  }

  /// Memory only while the remembered split's own proposal is on screen; a preview worked out from
  /// words after it (a rewrite, a refusal) is the person's words.
  public var source: Source {
    guard let rememberedSplit, shownProposalId == rememberedSplit.proposalId else { return .words }
    return .memory(fact: rememberedSplit.fact)
  }

  /// The remembered fact the preview on screen came from, if it did.
  public var rememberedFact: String? {
    if case .memory(let fact) = source { fact } else { nil }
  }

  /// The sheet's heading: where the preview came from, or the prompt to write.
  public var heading: String { rememberedFact == nil ? Self.prompt : Self.rememberedTitle }

  /// Confirming, confirmed, or perhaps filed: the sheet must not close, and its lists must not file
  /// it again, without handing the outcome back.
  public var holdsSheet: Bool { isConfirming || isUnconfirmed || confirmed != nil }

  /// The remembered split the card offered was refused: closing must read the list again, so the
  /// card stops offering it. The lists still work (`holdsSheet` stays false).
  public var isOutOfDate: Bool { rememberedRefused }

  /// A swipe down would skip `close()`: while the sheet holds an outcome or is out of date, its
  /// button is the only way out (it hands the outcome back, or has the list read again).
  public var closesByButtonOnly: Bool { holdsSheet || isOutOfDate }

  /// What Confirm wrote, for the screen's Undo: once only, however the sheet closes.
  public func handBack() -> ConfirmResult? {
    guard !handedBack, let confirmed else { return nil }
    handedBack = true
    return confirmed
  }

  /// What closing the sheet hands the screen.
  public enum Closing: Equatable, Sendable {
    /// Filed: the screen catches up and offers Undo (handed back once).
    case filed(ConfirmResult)
    /// Confirm's answer was lost: it may have been filed, so the screen reads the list again.
    case maybeFiled
    /// Nothing was written, but the remembered split the card offered was refused: the screen reads
    /// the list again, so the card doesn't keep offering it.
    case outOfDate
    /// Nothing was written (or it was already handed back).
    case nothing
  }

  /// The sheet is closing ("Done", "Close" or "Cancel").
  public func close() -> Closing {
    if let confirmed = handBack() { return .filed(confirmed) }
    if isUnconfirmed { return .maybeFiled }
    return rememberedRefused ? .outOfDate : .nothing
  }

  // MARK: Asking

  /// "Work it out".
  public func explain() {
    guard canExplain, let words = Self.words(text) else { return }
    askedFrom = nil
    ask { [api, questionId] in try await api.explainQuestion(id: questionId, ExplainInput(text: words)) }
  }

  /// "Answer", under a follow-up.
  public func answer() {
    guard canAnswer, case .proposal(let result) = phase, let words = Self.words(answerText) else { return }
    askedFrom = result
    let input = AnswerProposalInput(text: words, version: result.version)
    ask { [api] in try await api.answerProposal(id: result.proposalId, input) }
  }

  /// Cancel while working: back where it was asked from (the words, or the follow-up), nothing kept.
  public func cancel() {
    guard phase == .working else { return }
    task?.cancel()
    task = nil
    phase = askedFrom.map { .proposal($0) } ?? .writing
    askedFrom = nil
  }

  /// Back to the words from a preview ("Write it another way"), keeping them.
  public func rewrite() {
    guard case .proposal = phase else { return }
    phase = .writing
  }

  /// The call runs in a task Cancel can stop; its answer is applied only if that task is still the
  /// one awaited (a cancelled one, asked again since, never lands).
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
    askedFrom = nil
    answerText = ""
    guard result.understood || result.followUp != nil else {
      notice = Self.notUnderstood
      phase = .writing
      return
    }
    phase = .proposal(result)
  }

  /// Retryable failures keep the follow-up. A changed proposal returns both drafts to the editor.
  private func failed(_ error: any Error) {
    task = nil
    let previous = askedFrom
    askedFrom = nil
    let apiError = QuestionsModel.apiError(error)
    if previous != nil, case .proposalRefused(.movedOn, _) = apiError {
      text += text.isEmpty ? answerText : "\n\n" + answerText
      notice = Self.movedOn
      phase = .writing
      return
    }
    if !(error is CancellationError) { notice = apiError.userMessage }
    phase = previous.map { .proposal($0) } ?? .writing
  }

  // MARK: Confirm, then Remember

  /// "Confirm": the version the preview showed. A preview that moved on, went stale or expired goes
  /// back to the words; an answer that was lost keeps the sheet and offers Confirm again.
  public func confirm() async -> ConfirmResult? {
    let result: ExplainResult
    /// Confirm again after a lost answer: the first may have filed it, whatever this one meets.
    let afterLostAnswer: Bool
    switch phase {
    case .proposal(let shown) where shown.isConfirmable:
      result = shown
      afterLostAnswer = false
    case .unconfirmed(let shown):
      result = shown
      afterLostAnswer = true
    default: return nil
    }
    notice = nil
    let fromMemory = source != .words
    phase = .confirming(result)
    do {
      let confirmed = try await api.confirmProposal(id: result.proposalId, version: result.version)
      phase = .confirmed(confirmed, offer: result.remember)
      return confirmed
    } catch {
      let apiError = QuestionsModel.apiError(error)
      if apiError.mightHaveBeenApplied {
        notice = Self.couldNotConfirm
        phase = .unconfirmed(result)
        return nil
      }
      switch apiError {
      case .proposalRefused(.movedOn, _):
        // From memory there are no words to work it out again from.
        notice = fromMemory ? Self.rememberedMovedOn : Self.movedOn
        rememberedRefused = rememberedRefused || fromMemory
        phase = .writing
      case .proposalRefused(.stale, _), .proposalRefused(.undone, _), .notFound:
        notice = apiError.userMessage
        rememberedRefused = rememberedRefused || fromMemory
        phase = .writing
      default:
        if afterLostAnswer {
          // Refused before it ran (the per-minute write limit, say): the first Confirm may still have
          // filed it, so it stays "couldn't confirm", held, with the refusal's words.
          notice = "\(Self.couldNotConfirm) \(apiError.userMessage)"
          phase = .unconfirmed(result)
        } else {
          notice = apiError.userMessage
          phase = .proposal(result)
        }
      }
      return nil
    }
  }

  /// "Not now" on the offer to remember: done, nothing saved.
  public func declineRemember() {
    guard case .confirmed(let confirmed, _?) = phase else { return }
    phase = .confirmed(confirmed, offer: nil)
  }

  /// "Remember". Saved: done. Refused: the offer stays with the reason, and Not now still closes.
  public func remember() async {
    guard case .confirmed(let confirmed, let offer?) = phase else { return }
    notice = nil
    phase = .remembering(confirmed, offer: offer)
    do {
      let result = try await api.rememberProposal(id: confirmed.proposalId)
      remembered = result.fact
      if let replaced = result.replaced { notice = "Replaced “\(replaced.fact)”." }
      phase = .confirmed(confirmed, offer: nil)
    } catch {
      notice = QuestionsModel.apiError(error).userMessage
      phase = .confirmed(confirmed, offer: offer)
    }
  }
}
