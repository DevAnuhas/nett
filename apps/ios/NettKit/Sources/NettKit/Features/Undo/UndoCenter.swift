import Foundation
import Observation

/// The toasts after writes (the owner's trust rule 2: a reversible write offers Undo for at least
/// 8 seconds). One center per window; screens call `show(...)` after a write and the app's
/// snackbar host draws `items`.
///
/// Up to `maxItems` at once, each with its own deadline, as the web's toasts do: a second write
/// within 8 s never takes the first one's Undo away. A notice (nothing to do, `notify`) never
/// pushes out an item that has an action; when the stack is full of actions the notice is only
/// announced. Time is injected (`now`), so tests move it; the host calls `expire()` at
/// `nextDeadline`.
@MainActor
@Observable
public final class UndoCenter {
  public struct Item: Identifiable, Equatable, Sendable {
    public let id: UUID
    /// What happened, e.g. "Filed 12 as Groceries · Saved as a rule".
    public let message: String
    /// The button: "Undo", "View", "Try again"; "OK" for a notice, which only dismisses it.
    public let actionLabel: String
    /// False for a notice: its button only dismisses it.
    public let hasAction: Bool
    public let deadline: Date
  }

  public static let maxItems = 3
  /// Minimum time on screen; longer while VoiceOver runs (it must be read out and reached).
  public static let seconds: TimeInterval = 8
  public static let voiceOverSeconds: TimeInterval = 20
  public static let noticeLabel = "OK"

  public private(set) var items: [Item] = []
  /// The item whose action is running (its button shows progress; it does not expire meanwhile).
  public private(set) var running: UUID?

  private var actions: [UUID: @MainActor () async -> Void] = [:]
  private let now: @Sendable () -> Date
  private let isVoiceOverRunning: @MainActor () -> Bool
  private let announce: @MainActor (String) -> Void

  /// The app passes VoiceOver's state and a spoken announcement; previews and tests the defaults.
  public init(
    now: @escaping @Sendable () -> Date = { Date() },
    isVoiceOverRunning: @escaping @MainActor () -> Bool = { false },
    announce: @escaping @MainActor (String) -> Void = { _ in }
  ) {
    self.now = now
    self.isVoiceOverRunning = isVoiceOverRunning
    self.announce = announce
  }

  /// The earliest deadline of an item that can expire (the host sleeps until then).
  public var nextDeadline: Date? {
    items.filter { $0.id != running }.map(\.deadline).min()
  }

  /// Offers `action` (Undo by default) under `message` for at least 8 seconds.
  @discardableResult
  public func show(
    _ message: String, actionLabel: String = "Undo", undo action: @escaping @MainActor () async -> Void
  ) -> Item {
    let item = makeItem(message, actionLabel: actionLabel, hasAction: true)
    if items.count >= Self.maxItems {
      // Make room: the oldest notice first, else the oldest item that is not running.
      let victim = items.first { !$0.hasAction } ?? items.first { $0.id != running }
      if let victim { remove(victim.id) }
    }
    items.append(item)
    actions[item.id] = action
    announce("\(message). \(actionLabel) available.")
    return item
  }

  /// Says what happened when there is nothing to undo ("Answered", "Couldn't undo: …"). It never
  /// replaces an item with an action: with the stack full of those, it is only announced.
  @discardableResult
  public func notify(_ message: String) -> Item? {
    announce(message)
    if items.count >= Self.maxItems {
      guard let oldNotice = items.first(where: { !$0.hasAction }) else { return nil }
      remove(oldNotice.id)
    }
    let item = makeItem(message, actionLabel: Self.noticeLabel, hasAction: false)
    items.append(item)
    return item
  }

  /// Runs the item's action once (a notice is just dismissed). The item goes when the action
  /// returns; anything the action shows (e.g. "Couldn't undo that") stays.
  public func perform(_ item: Item) async {
    guard items.contains(item), running == nil else { return }
    guard item.hasAction, let action = actions[item.id] else {
      remove(item.id)
      return
    }
    running = item.id
    await action()
    running = nil
    remove(item.id)
  }

  public func isRunning(_ item: Item) -> Bool { running == item.id }

  /// Removes every item past its deadline (not the one running).
  public func expire() {
    let time = now()
    for item in items where item.deadline <= time && item.id != running {
      remove(item.id)
    }
  }

  public func dismiss(_ item: Item) {
    guard item.id != running else { return }
    remove(item.id)
  }

  /// Sign-out: nothing meant for the last person stays.
  public func dismissAll() {
    items = []
    actions = [:]
    running = nil
  }

  private func makeItem(_ message: String, actionLabel: String, hasAction: Bool) -> Item {
    let lifetime = isVoiceOverRunning() ? Self.voiceOverSeconds : Self.seconds
    return Item(
      id: UUID(), message: message, actionLabel: actionLabel, hasAction: hasAction,
      deadline: now().addingTimeInterval(lifetime))
  }

  private func remove(_ id: UUID) {
    items.removeAll { $0.id == id }
    actions[id] = nil
  }
}
