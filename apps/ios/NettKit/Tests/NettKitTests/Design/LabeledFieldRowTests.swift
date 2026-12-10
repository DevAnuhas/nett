import SwiftUI
import Testing

@testable import NettKit

/// Settings > Profile's name row (owner rule, approved 4 Dec 2026): a persistent "Name" label on
/// the left and the editable name trailing, like its label/value neighbours. Synthetic values only.
@MainActor
@Suite("Design: labelled field row (Settings > Profile name)")
struct LabeledFieldRowTests {
  /// The row at phone width in `scheme`, its text in a colour the field's placeholder never uses.
  static func row(_ value: String, scheme: ColorScheme) throws -> Rendered {
    try Rendered(
      LabeledFieldRow("Name", text: .constant(value), prompt: "Your name")
        .foregroundStyle(Color(.sRGB, red: 1, green: 0, blue: 0))
        .padding(.horizontal, 16)
        .frame(width: 360, height: 44)
        .background(scheme == .dark ? Color.black : Color.white),
      scheme: scheme)
  }

  /// Whether the label's red text is drawn in the row's leading third (where "Name" sits).
  static func labelShows(_ image: Rendered) -> Bool {
    for y in stride(from: 4.0, through: 40.0, by: 0.5) {
      for x in stride(from: 16.0, through: 120.0, by: 0.5) {
        if let color = image.color(atPoint: x, y), Rendered.close(color, 0xFF0000, tolerance: 40) { return true }
      }
    }
    return false
  }

  @Test(
    "the Name label stays on the left, empty and filled, light and dark",
    arguments: ["", "Sample Owner", "Sampleperson With A Very Long Synthetic Name For Wrapping"])
  func labelPersists(_ value: String) throws {
    for scheme in [ColorScheme.light, .dark] {
      #expect(Self.labelShows(try Self.row(value, scheme: scheme)), "\"\(value)\" \(scheme): no visible Name label")
    }
  }

  @Test("the row stays one row tall at phone width, whatever the name")
  func height() throws {
    for value in ["", "Sample Owner"] {
      #expect(try Self.row(value, scheme: .light).size.height == 44)
    }
  }

  /// Review of #117, 10 Dec 2026: at accessibility sizes `LabeledContent` reported label and field as
  /// one element, whose middle (where a tap and VoiceOver's activation land) focused nothing. The row
  /// now stacks the label above the field itself.
  @Test("at accessibility sizes the label goes above the field: the row takes two lines")
  func stacks() throws {
    func height(_ size: DynamicTypeSize) throws -> CGFloat {
      try Rendered(
        LabeledFieldRow("Name", text: .constant("Sample Owner"), prompt: "Your name")
          .font(.system(size: 17))
          .dynamicTypeSize(size)
          .padding(.horizontal, 16)
          .background(Color.white),
        width: 360
      ).size.height
    }
    let beside = try height(.large)
    #expect(try height(.accessibility3) > beside * 1.5, "beside: \(beside)")
  }

  @Test("a tap on the label focuses the field, which carries the row's words for VoiceOver")
  func labelFocuses() throws {
    let source = try UXAuditSource.file("NettKit/Sources/NettKit/Design/LabeledFieldRow.swift")
    #expect(source.matches(#"\.onTapGesture \{ focused = true \}"#).count == 1)
    #expect(source.matches(#"field\.focused\(\$focused\)"#).count == 1, "on the field itself, in both layouts")
    #expect(source.matches(#"\.accessibilityHidden\(true\)"#).count == 1, "the label is never spoken")
  }
}
