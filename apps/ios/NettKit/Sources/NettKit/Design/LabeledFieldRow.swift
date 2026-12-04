import SwiftUI

/// An editable form row laid out like its label/value neighbours (owner rule, approved 4 Dec 2026):
/// the label always visible on the leading side, the editable field trailing-aligned on the same
/// row. The label stays when the field is empty, filled or focused (a placeholder alone is not a
/// label). VoiceOver hears the label once: the field carries it, and the visible label is hidden
/// from it, so "Name" is never spoken twice.
public struct LabeledFieldRow: View {
  let label: String
  @Binding var text: String
  let prompt: String

  /// `label` is shown and spoken ("Name"); `prompt` is the placeholder while empty ("Your name").
  public init(_ label: String, text: Binding<String>, prompt: String) {
    self.label = label
    _text = text
    self.prompt = prompt
  }

  public var body: some View {
    LabeledContent {
      TextField(label, text: $text, prompt: Text(prompt))
        .multilineTextAlignment(.trailing)
    } label: {
      Text(label).accessibilityHidden(true)
    }
  }
}
