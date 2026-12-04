import SwiftUI

/// What a button that does work is doing (trust rule 5: pressed, loading and done states).
///
/// Set it with `.buttonWork(_:)` on the button. `WorkingLabel` draws it (a spinner or a checkmark
/// in the icon's place, never changing the button's size) and `PrimaryButtonStyle` keeps the
/// accent fill while it is not `.idle`. The button is disabled until it is `.idle` again.
public enum ButtonWork: Hashable, Sendable {
  /// Ready: the label as written.
  case idle
  /// The action is running: a spinner in the icon's place (or over the hidden title).
  case working
  /// The action finished: a checkmark in the icon's place (or over the hidden title).
  case done

  /// `.working` while `isWorking`, else `.idle`: `.buttonWork(.working(when: model.isSaving))`.
  public static func working(when isWorking: Bool) -> ButtonWork { isWorking ? .working : .idle }

  /// What VoiceOver adds after the label: nothing, "In progress", or "Done".
  public var spokenValue: String {
    switch self {
    case .idle: ""
    case .working: "In progress"
    case .done: "Done"
    }
  }
}

private struct ButtonWorkKey: EnvironmentKey {
  static let defaultValue = ButtonWork.idle
}

extension EnvironmentValues {
  /// The work state of the buttons below; set it with `.buttonWork(_:)`.
  public var buttonWork: ButtonWork {
    get { self[ButtonWorkKey.self] }
    set { self[ButtonWorkKey.self] = newValue }
  }
}

extension View {
  /// Shows `work` in this button's `WorkingLabel` and style, and disables the button until it is
  /// `.idle` again (no second tap while the first one runs or while "done" shows).
  public func buttonWork(_ work: ButtonWork) -> some View {
    environment(\.buttonWork, work).disabled(work != .idle)
  }
}
