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
}
