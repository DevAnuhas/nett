import SwiftUI
import Testing

@testable import NettKit

/// Simulator screenshots, 10 Dec 2026: at the largest text, More's and Settings' one-word titles
/// broke mid-word beside their icon ("Spend-ing", "Set-tings"). `.row` puts the icon above the
/// title at accessibility sizes and is the system's own label at every other size.
///
/// The font is fixed at 17 pt: macOS ignores `dynamicTypeSize` for text styles, but the environment
/// value the style reads is set, so the layout switch itself is what these tests see.
@Suite("Design: a row's icon goes above its title at accessibility sizes")
@MainActor
struct RowLabelStyleTests {
  static func label(_ size: DynamicTypeSize, style: some LabelStyle) -> some View {
    Label("Spending", systemImage: "chart.pie")
      .font(.system(size: 17))
      .labelStyle(style)
      .dynamicTypeSize(size)
  }

  @Test("at an accessibility size the icon and the title take a line each")
  func stacked() throws {
    let row = try Rendered(Self.label(.accessibility3, style: .row), width: 300)
    let beside = try Rendered(Self.label(.accessibility3, style: .titleAndIcon), width: 300)
    #expect(row.size.height > beside.size.height * 1.5, "icon above title: \(row.size.height) vs \(beside.size.height)")
  }

  @Test("at every standard size it is the system's label, unchanged", arguments: [DynamicTypeSize.large, .xxxLarge])
  func unchanged(size: DynamicTypeSize) throws {
    let row = try Rendered(Self.label(size, style: .row), width: 300)
    let system = try Rendered(Self.label(size, style: .automatic), width: 300)
    #expect(row.size == system.size)
  }
}
