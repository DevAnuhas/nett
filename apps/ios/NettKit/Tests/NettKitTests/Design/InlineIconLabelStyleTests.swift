import SwiftUI
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026: "Does not add up" sat far from its icon. In a list the system's label style
/// puts the icon in the row's icon column, a gutter meant for a row that is one label; a small
/// label inside a card needs its icon beside its own words.
@MainActor
@Suite("Design: an inline label keeps its icon beside its words")
struct InlineIconLabelStyleTests {
  @Test("the icon and the words are one small step apart, whatever the text size",
        arguments: [Font.caption.weight(.semibold), .footnote, .headline])
  func gap(font: Font) throws {
    let label = try Rendered(Label("Does not add up", systemImage: "exclamationmark.circle").labelStyle(.inlineIcon).font(font))
    let icon = try Rendered(Image(systemName: "exclamationmark.circle").font(font))
    let words = try Rendered(Text("Does not add up").font(font))
    #expect(abs(label.size.width - (icon.size.width + ControlSpacing.small + words.size.width)) <= 0.5)
  }

  @Test("words that wrap stay beside the icon, which keeps to the first line")
  func wraps() throws {
    let font = Font.caption.weight(.semibold)
    let label = try Rendered(
      Label("Does not add up with the statement Nett read", systemImage: "exclamationmark.circle").labelStyle(.inlineIcon).font(font),
      width: 120)
    let oneLine = try Rendered(Text("Does").font(font))
    #expect(label.size.width <= 120)
    #expect(label.size.height >= 2 * oneLine.size.height - 1)
  }
}
