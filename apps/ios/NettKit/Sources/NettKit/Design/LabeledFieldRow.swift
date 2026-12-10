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
///
/// `field` is the text field itself, never a stack around it: the row's focus goes on it, and a
/// stack cannot take focus (review of #117, 10 Dec 2026: Notifications' threshold wrapped "Rs" and
/// its field in one, so a tap on its label focused nothing). Text drawn before the field, such as a
/// currency, goes in `prefix`.
public struct LabeledFieldRow<Field: View>: View {
  let label: String
  let prefix: Text?
  let field: Field
  @Environment(\.dynamicTypeSize) private var typeSize
  @FocusState private var focused: Bool

  /// `label` is shown; `field` is the editable field, titled with the same words for VoiceOver;
  /// `prefix` is drawn just before the field ("Rs").
  public init(_ label: String, prefix: Text? = nil, @ViewBuilder field: () -> Field) {
    self.label = label
    self.prefix = prefix
    self.field = field()
  }

  public var body: some View {
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 4) {
        labelText
        fieldLine.multilineTextAlignment(.leading)
      }
    } else {
      LabeledContent {
        fieldLine.multilineTextAlignment(.trailing)
      } label: {
        labelText
      }
    }
  }

  /// The prefix, if any, and the field, which takes the row's focus.
  private var fieldLine: some View {
    HStack(spacing: 4) {
      if let prefix { prefix }
      field.focused($focused)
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
