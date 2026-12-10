import NettKit
import SwiftUI

// The snackbars for `UndoCenter` (NettKit): up to three toasts, each with its own 8 s (20 s with
// VoiceOver) and its own button. One center per window, injected with `.undoSnackbarHost(center)`;
// screens call `center.show(...)` after a write, `center.notify(...)` when there is nothing to undo.

extension UndoCenter {
  /// The app's center: VoiceOver's state sets how long a toast stays, and each is announced.
  static func app() -> UndoCenter {
    UndoCenter(
      isVoiceOverRunning: { UIAccessibility.isVoiceOverRunning },
      announce: { AccessibilityNotification.Announcement($0).post() })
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
        Task { await center.perform(item) }
      } label: {
        // The spinner is drawn over the hidden label, so the toast keeps its width while undoing.
        WorkingLabel(item.actionLabel)
          .fontWeight(.semibold)
          .frame(minWidth: 44, minHeight: 44)
          .contentShape(Rectangle())
      }
      .buttonStyle(.borderless)
      .buttonWork(.working(when: center.isRunning(item)))
      .disabled(center.running != nil)
    }
    .padding(.leading, 16)
    .padding(.trailing, 8)
    .padding(.vertical, 4)
    .background(Color.palette.raised, in: .rect(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.palette.border, lineWidth: 0.5))
    .padding(.horizontal, 12)
    .accessibilityElement(children: .combine)
    .speakingAmounts(of: item.message)
    .accessibilityAction(named: Text(item.actionLabel)) { Task { await center.perform(item) } }
  }
}

private struct UndoSnackbarStack: View {
  let center: UndoCenter
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    VStack(spacing: 8) {
      ForEach(center.items) { item in
        UndoSnackbar(center: center, item: item)
          // Reduce Motion: a fade, no slide.
          .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
      }
    }
    .padding(.bottom, 8)
    .animation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy, value: center.items)
    .task(id: center.nextDeadline) {
      guard let deadline = center.nextDeadline else { return }
      let wait = deadline.timeIntervalSinceNow
      if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
      guard !Task.isCancelled else { return }
      center.expire()
    }
  }
}

extension View {
  /// Shows the center's snackbars above the bottom edge of this view, `bottomClearance` higher
  /// where something floats over that edge (the tab bar).
  func undoSnackbarHost(_ center: UndoCenter, bottomClearance: CGFloat = 0) -> some View {
    overlay(alignment: .bottom) {
      UndoSnackbarStack(center: center).padding(.bottom, bottomClearance)
    }
    .environment(center)
  }
}
