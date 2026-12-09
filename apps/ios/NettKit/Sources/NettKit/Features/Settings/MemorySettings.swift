import Foundation
import Observation

/// Settings › What Nett remembers (docs/ai.md §7): the facts, newest first, each in plain words
/// with the payment it came from and, when it has one, the split it fills in. The person edits a
/// fact's words, stops a split filling in, or deletes the fact after a confirmation. Memory is kept
/// when AI is off (remembered splits still fill in; facts stop reaching the model). Draft words for
/// the owner (docs/ios/DECISIONS-FOR-OWNER.md, "Proposed in the build").
@MainActor
@Observable
public final class MemorySettingsModel {
  // MARK: Words (proposed, for the owner)

  public static let title = "What Nett remembers"
  /// The list's section heading (VoiceOver focus lands here after the last fact goes).
  public static let heading = "Remembered"
  public static let intro =
    "Things you asked Nett to remember. A remembered split fills in the next payment to that merchant, for you to confirm."
  public static let empty = "Nothing yet. After you file a payment from what you wrote, Nett can remember it."
  public static let offNote = "AI is off. Remembered splits still fill in; nothing here goes to OpenAI."

  public enum Confirm {
    public static let title = "Forget this?"
    public static let message = "Nett stops using it. Payments already filed stay as they are."
    public static let button = "Forget"
  }

  public private(set) var facts: [MemoryFact] = []
  /// Where VoiceOver focus goes after a delete: the next fact, else the section heading.
  public private(set) var focusAfterDelete: FocusRequest<RemovalFocus<String>>?
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: String?
  public private(set) var deleting: Set<String> = []
  public private(set) var actionError: String?
  /// Bumped after each successful change (the view's success haptic).
  public private(set) var writes = 0

  private let api: any NettAPI
  /// Bumped by every change made here (Forget, an edit, a fact found gone): a list read that
  /// started before one is older than what is shown, and is dropped.
  private var changes = 0

  public init(api: any NettAPI) {
    self.api = api
  }

  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    let seen = changes
    do {
      let read = try await api.memory()
      guard seen == changes else { return }
      facts = read
      loadError = nil
      hasLoaded = true
    } catch {
      guard seen == changes else { return }
      loadError = APIError.userMessage(for: error)
    }
  }

  /// An edit saved in the editor: the fact takes its place (a fact deleted meanwhile is not brought
  /// back).
  public func replace(_ fact: MemoryFact) {
    guard let index = facts.firstIndex(where: { $0.id == fact.id }) else { return }
    facts[index] = fact
    changes += 1
    writes += 1
  }

  /// The editor found the fact forgotten elsewhere: it leaves the list with the server's words in
  /// the footer (the editor closed with them), and focus moves on as after Forget.
  public func removeGone(id: String, message: String?) {
    actionError = message
    guard facts.contains(where: { $0.id == id }) else { return }
    focusAfterDelete = FocusRequest(.after(removing: id, from: facts.map(\.id)), serial: writes + 1)
    facts.removeAll { $0.id == id }
    changes += 1
    writes += 1
  }

  /// "Forget" after the confirmation. True when it is gone (already gone counts: delete is
  /// idempotent).
  @discardableResult
  public func delete(_ fact: MemoryFact) async -> Bool {
    guard !deleting.contains(fact.id) else { return false }
    deleting.insert(fact.id)
    defer { deleting.remove(fact.id) }
    actionError = nil
    do {
      try await api.deleteMemoryFact(id: fact.id)
    } catch APIError.notFound {
      // Already gone: the outcome is the same.
    } catch {
      actionError = APIError.userMessage(for: error)
      return false
    }
    focusAfterDelete = FocusRequest(.after(removing: fact.id, from: facts.map(\.id)), serial: writes + 1)
    facts.removeAll { $0.id == fact.id }
    changes += 1
    writes += 1
    return true
  }

  /// Whether the off note shows: AI isn't running for the person (off, not agreed, or the demo), so
  /// nothing goes to OpenAI, while remembered splits still fill in. Nil fields (the app API doesn't
  /// send the switch yet): no note.
  public static func showsOffNote(_ fields: AIProfileFields?, isDemo: Bool) -> Bool {
    guard let fields else { return false }
    return AISettingsModel.status(fields, isDemo: isDemo) != .on
  }

  // MARK: Lines

  /// Where it came from, in words: "From a payment on 3 Dec".
  public static func sourceLine(_ fact: MemoryFact, today: LocalDate) -> String {
    "From a payment on \(DayText.shortDate(fact.source.date, today: today))"
  }

  /// The split it fills in, in words: "Fills in Groceries: you 1, Ama 1, Kamal 2". Nil when the fact
  /// is context only.
  public static func splitLine(_ fact: MemoryFact) -> String? {
    guard let split = fact.split else { return nil }
    let shares = ["you \(split.myWeight)"] + split.shares.map { "\($0.name) \($0.weight)" }
    return "Fills in \(split.category.name): \(shares.joined(separator: ", "))"
  }
}

/// Editing one remembered fact: its words (1-280 characters), and "Stop filling in this split",
/// which keeps the fact as context only. What the person first wrote is shown and never edited.
@MainActor
@Observable
public final class MemoryEditModel {
  // MARK: Words (proposed, for the owner)

  public static let title = "Edit what Nett remembers"
  public static let wordsLabel = "What Nett remembers"
  public static let youWrote = "You wrote"
  /// The editor's primary names its outcome (trust rule 1; UX audit, 9 Dec 2026: it read "Save").
  public static let saveLabel = "Save the new wording"
  public static let clearSplitLabel = "Stop filling in this split"
  public static let clearSplitNote = "Nett keeps the fact but stops filling in this split."

  public enum ClearSplitConfirm {
    public static let title = "Stop filling in this split?"
    public static let message = "Nett keeps the fact as context. To fill the split in again, remember it from a payment."
    public static let button = "Stop filling in"
  }
  public static let tooLong = "Keep it to 280 characters."
  /// The fact was forgotten elsewhere (the server answered not found): the editor closes with this.
  public static let goneMessage = "That isn’t remembered any more."
  public static let maxCharacters = 280

  public var text: String
  public private(set) var fact: MemoryFact
  public private(set) var isSaving = false
  public private(set) var isClearingSplit = false
  /// Why the last change didn't save, in words.
  public private(set) var problem: String?
  /// The fact was forgotten elsewhere (the server answered not found): nothing more can be sent,
  /// and the screen drops it and closes the editor.
  public private(set) var isGone = false

  private let api: any NettAPI

  public init(api: any NettAPI, fact: MemoryFact) {
    self.api = api
    self.fact = fact
    text = fact.fact
  }

  /// The words as sent: trimmed, 1-280 characters.
  public static func words(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return (1...maxCharacters).contains(trimmed.utf16.count) ? trimmed : nil
  }

  public var isTooLong: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count > Self.maxCharacters }

  public var isBusy: Bool { isSaving || isClearingSplit }

  /// The words changed and can be sent.
  public var canSave: Bool {
    guard !isBusy, !isGone, let words = Self.words(text) else { return false }
    return words != fact.fact
  }

  public var canClearSplit: Bool { !isBusy && !isGone && fact.split != nil }

  /// "Save": the new words. Returns the saved fact.
  public func save() async -> MemoryFact? {
    guard canSave, let words = Self.words(text) else { return nil }
    isSaving = true
    defer { isSaving = false }
    return await send(MemoryFactPatch(fact: words))
  }

  /// "Stop filling in this split": the fact stays, as context only. Returns the saved fact.
  public func clearSplit() async -> MemoryFact? {
    guard canClearSplit else { return nil }
    isClearingSplit = true
    defer { isClearingSplit = false }
    return await send(MemoryFactPatch(split: .null))
  }

  private func send(_ patch: MemoryFactPatch) async -> MemoryFact? {
    problem = nil
    do {
      let saved = try await api.updateMemoryFact(id: fact.id, patch)
      let unsaved = text.trimmingCharacters(in: .whitespacesAndNewlines) != fact.fact
      fact = saved
      // Words still being edited stay; otherwise the field shows what was saved.
      if !unsaved || patch.fact != nil { text = saved.fact }
      return saved
    } catch {
      if case .notFound = QuestionsModel.apiError(error) {
        // The app's own words: the server's are written for agents.
        problem = Self.goneMessage
        isGone = true
      } else {
        problem = APIError.userMessage(for: error)
      }
      return nil
    }
  }
}
