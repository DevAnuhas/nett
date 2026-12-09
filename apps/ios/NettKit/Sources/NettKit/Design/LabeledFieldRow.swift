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
public struct LabeledFieldRow<Field: View>: View {
  let label: String
  let field: Field

  /// `label` is shown; `field` is the editable field, titled with the same words for VoiceOver.
  public init(_ label: String, @ViewBuilder field: () -> Field) {
    self.label = label
    self.field = field()
  }

  public var body: some View {
    LabeledContent {
      field.multilineTextAlignment(.trailing)
    } label: {
      Text(label).accessibilityHidden(true)
    }
  }
}

extension LabeledFieldRow where Field == TextField<Text> {
  /// `label` is shown and spoken ("Name"); `prompt` is the placeholder while empty ("Your name").
  public init(_ label: String, text: Binding<String>, prompt: String) {
    self.init(label) { TextField(label, text: text, prompt: Text(prompt)) }
  }
}
