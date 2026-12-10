import SwiftUI

/// An editable form row laid out like its label/value neighbours (owner rule, approved 4 Dec 2026):
/// the label always visible on the leading side, the editable field trailing-aligned on the same
/// row. The label stays when the field is empty, filled or focused (a placeholder alone is not a
/// label). VoiceOver hears the label once: the field carries it, and the visible label is hidden
/// from it, so "Name" is never spoken twice.
///
/// A field that needs its own modifiers (a keyboard type, focus, an identifier) is passed in whole,
/// so they sit on the `TextField` itself: on the row they would land on its container and never
/// reach the field (9 Dec 2026, Add account's number pads).
///
/// A tap on the label focuses the field too. At accessibility sizes the label goes above the field
/// in a plain stack, not `LabeledContent`: there `LabeledContent` reported label and field as one
/// element, whose middle falls between the two, so a tap there and VoiceOver's activation focused
/// nothing (review of #117, 10 Dec 2026). In the stack the field's frame is its own.
public struct LabeledFieldRow<Field: View>: View {
  let label: String
  let field: Field
  @Environment(\.dynamicTypeSize) private var typeSize
  @FocusState private var focused: Bool

  /// `label` is shown; `field` is the editable field, titled with the same words for VoiceOver.
  public init(_ label: String, @ViewBuilder field: () -> Field) {
    self.label = label
    self.field = field()
  }

  public var body: some View {
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 4) {
        labelText
        field.focused($focused).multilineTextAlignment(.leading)
      }
    } else {
      LabeledContent {
        field.focused($focused).multilineTextAlignment(.trailing)
      } label: {
        labelText
      }
    }
  }

  /// Shown, and a way into the field; never spoken (the field carries the words).
  private var labelText: some View {
    Text(label)
      .accessibilityHidden(true)
      .contentShape(.rect)
      .onTapGesture { focused = true }
  }
}

extension LabeledFieldRow where Field == TextField<Text> {
  /// `label` is shown and spoken ("Name"); `prompt` is the placeholder while empty ("Your name").
  public init(_ label: String, text: Binding<String>, prompt: String) {
    self.init(label) { TextField(label, text: text, prompt: Text(prompt)) }
  }
}
