import SwiftUI

/// Reversible writes offer Undo for at least 8 seconds (the owner's trust rule 2). One center per
/// window, injected with `.undoSnackbarHost(center)`; screens call `center.show(...)` after a write.
@MainActor
@Observable
final class UndoCenter {
  struct Item: Identifiable, Equatable {
    let id = UUID()
    /// What happened, e.g. "Filed 12 as Groceries · Saved as a rule".
    let message: String
    /// The outcome of the button, e.g. "Undo".
    let actionLabel: String
    static func == (lhs: Item, rhs: Item) -> Bool { lhs.id == rhs.id }
  }

  /// Minimum time on screen; longer while VoiceOver runs (it must be read out and reached).
  static let seconds: Double = 8
  static let voiceOverSeconds: Double = 20

  private(set) var current: Item?
  private(set) var isUndoing = false
  private var action: (@MainActor () async -> Void)?
  private var timer: Task<Void, Never>?

  func show(_ message: String, actionLabel: String = "Undo", undo: @escaping @MainActor () async -> Void) {
    timer?.cancel()
    let item = Item(message: message, actionLabel: actionLabel)
    current = item
    action = undo
    isUndoing = false
    AccessibilityNotification.Announcement("\(message). \(actionLabel) available.").post()
    let seconds = UIAccessibility.isVoiceOverRunning ? Self.voiceOverSeconds : Self.seconds
    timer = Task { [weak self] in
      try? await Task.sleep(for: .seconds(seconds))
      guard !Task.isCancelled else { return }
      self?.dismiss(item)
    }
  }

  func undo() async {
    guard let action, let started = current, !isUndoing else { return }
    isUndoing = true
    timer?.cancel()
    await action()
    isUndoing = false
    // The action may have shown a new item (e.g. "Couldn't undo that"): keep it.
    guard current == started else { return }
    current = nil
    self.action = nil
  }

  func dismiss(_ item: Item? = nil) {
    if let item, item != current { return }
    timer?.cancel()
    current = nil
    action = nil
  }
}

private struct UndoSnackbar: View {
  let center: UndoCenter
  let item: UndoCenter.Item

  var body: some View {
    HStack(spacing: 12) {
      Text(item.message)
        .font(.subheadline)
        .foregroundStyle(Color.palette.textPrimary)
        .frame(maxWidth: .infinity, alignment: .leading)
      Button {
        Task { await center.undo() }
      } label: {
        if center.isUndoing {
          ProgressView()
        } else {
          Text(item.actionLabel).fontWeight(.semibold)
        }
      }
      .buttonStyle(.borderless)
      .disabled(center.isUndoing)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 12)
    .background(Color.palette.raised, in: .rect(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.palette.border, lineWidth: 0.5))
    .padding(.horizontal, 12)
    .accessibilityElement(children: .combine)
    .accessibilityAction(named: Text(item.actionLabel)) { Task { await center.undo() } }
  }
}

extension View {
  /// Shows the center's snackbar above the bottom edge (and the tab bar) of this view.
  func undoSnackbarHost(_ center: UndoCenter) -> some View {
    overlay(alignment: .bottom) {
      if let item = center.current {
        UndoSnackbar(center: center, item: item)
          .padding(.bottom, 8)
          .transition(.move(edge: .bottom).combined(with: .opacity))
      }
    }
    .animation(.snappy, value: center.current)
    .environment(center)
  }
}
