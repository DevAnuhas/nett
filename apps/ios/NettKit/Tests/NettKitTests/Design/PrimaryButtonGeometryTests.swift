import SwiftUI
import Testing

@testable import NettKit

/// Defect 2 (first install): after a tap a larger spinner appeared and the button grew. Every state
/// of the primary button must have the same frame: idle, pressed, working, done, and disabled.
///
/// Text size: macOS ignores `dynamicTypeSize` for text styles (`.headline` is the same size at
/// `.accessibility5`), so large text is also checked with explicit fonts up to 53 pt, the body
/// size at iOS's largest accessibility setting.
@Suite("Design: the primary button keeps its size in every state")
@MainActor
struct PrimaryButtonGeometryTests {
  /// A label with an icon (the spinner takes the icon's slot) and one without (the title is
  /// hidden in place under the spinner), short and long (wraps when the width is fixed).
  enum Content: CaseIterable, CustomTestStringConvertible {
    case iconAndTitle, titleOnly, longTitle

    var title: String {
      switch self {
      case .iconAndTitle: "Add a passkey"
      case .titleOnly: "Record Rs 4,500.00 counted"
      case .longTitle: "File 12 payments from Sample Cafe as Groceries and save it as a rule"
      }
    }

    var systemImage: String? { self == .iconAndTitle ? "person.badge.key.fill" : nil }
    var testDescription: String { "\(self)" }
  }

  /// The text size inside the label: the style's `.headline`, or explicit larger fonts.
  enum TextSize: CaseIterable, CustomTestStringConvertible {
    case headline, largeTitle, accessibility5

    var font: Font? {
      switch self {
      case .headline: nil
      case .largeTitle: .largeTitle
      case .accessibility5: .system(size: 53, weight: .semibold)
      }
    }

    var testDescription: String { "\(self)" }
  }

  /// `nil` = the button's ideal width; 320 = a phone's bottom bar, full width (wrapping text).
  static let widths: [CGFloat?] = [nil, 320]

  static func button(
    _ content: Content, _ textSize: TextSize, controlSize: ControlSize, work: ButtonWork, enabled: Bool = true
  ) -> some View {
    Button(action: {}) {
      WorkingLabel(content.title, systemImage: content.systemImage)
        .font(textSize.font)
        .frame(maxWidth: .infinity)
    }
    .buttonStyle(PrimaryButtonStyle(fill: Color(rgb: AccentRole.accent.darkHex), onFill: Color(rgb: AccentRole.onAccent.darkHex)))
    .buttonWork(work)
    .disabled(!enabled)
    .controlSize(controlSize)
    .dynamicTypeSize(textSize == .accessibility5 ? .accessibility5 : .large)
  }

  /// The style's drawing with the pressed flag set (a real press can't be rendered).
  static func pressed(_ content: Content, _ textSize: TextSize, controlSize: ControlSize) -> some View {
    PrimaryButtonFace(
      isPressed: true, fill: Color(rgb: AccentRole.accent.darkHex), onFill: Color(rgb: AccentRole.onAccent.darkHex)
    ) {
      WorkingLabel(content.title, systemImage: content.systemImage)
        .font(textSize.font)
        .frame(maxWidth: .infinity)
    }
    .controlSize(controlSize)
    .dynamicTypeSize(textSize == .accessibility5 ? .accessibility5 : .large)
  }

  @Test(
    "idle, pressed, working, done and disabled have identical width and height",
    arguments: Content.allCases, TextSize.allCases)
  func sameFrame(_ content: Content, _ textSize: TextSize) throws {
    for controlSize in [ControlSize.regular, .large] {
      for width in Self.widths {
        let idle = try Rendered(Self.button(content, textSize, controlSize: controlSize, work: .idle), width: width).size
        let states: [(String, CGSize)] = [
          ("pressed", try Rendered(Self.pressed(content, textSize, controlSize: controlSize), width: width).size),
          ("working", try Rendered(Self.button(content, textSize, controlSize: controlSize, work: .working), width: width).size),
          ("done", try Rendered(Self.button(content, textSize, controlSize: controlSize, work: .done), width: width).size),
          (
            "disabled",
            try Rendered(Self.button(content, textSize, controlSize: controlSize, work: .idle, enabled: false), width: width).size
          ),
        ]
        for (state, size) in states {
          #expect(size == idle, "\(state) vs idle, \(controlSize), width \(width.map { "\($0)" } ?? "ideal")")
        }
      }
    }
  }

  @Test("the button is never shorter than the tap target: 44 pt, 50 pt when large")
  func minimumHeight() throws {
    let regular = try Rendered(Self.button(.iconAndTitle, .headline, controlSize: .regular, work: .idle)).size
    let large = try Rendered(Self.button(.iconAndTitle, .headline, controlSize: .large, work: .idle)).size
    let small = try Rendered(Self.button(.iconAndTitle, .headline, controlSize: .small, work: .idle)).size
    #expect(regular.height == 44)
    #expect(large.height == 50)
    #expect(small.height == 44, "a small control size never goes under the tap target")
  }

  @Test("large text grows the button instead of clipping it, the same in every state")
  func largeTextGrows() throws {
    let standard = try Rendered(Self.button(.longTitle, .headline, controlSize: .large, work: .idle), width: 320).size
    let large = try Rendered(Self.button(.longTitle, .accessibility5, controlSize: .large, work: .idle), width: 320).size
    let largeWorking = try Rendered(Self.button(.longTitle, .accessibility5, controlSize: .large, work: .working), width: 320)
      .size
    #expect(large.height > standard.height * 2, "53 pt text wraps onto several lines")
    #expect(large.width == 320)
    #expect(largeWorking == large)
  }

  @Test("buttons in a card are as tall as they are alone: a wrapped one keeps its padding")
  func wrappedLabelIsNotSqueezed() throws {
    let fill = AccentRole.accent.darkHex
    func button(_ content: Content) -> some View { Self.button(content, .headline, controlSize: .regular, work: .idle) }
    let alone = try Content.allCases.flatMap { try Rendered(button($0), width: 240).runs(of: fill, atX: 6) }
    let card = try Rendered(questionCard(buttons: ForEach(Content.allCases, id: \.self) { button($0) }), width: 240)
    #expect(alone.count == Content.allCases.count)
    #expect(alone[2] > alone[0], "the long title wraps")
    #expect(card.runs(of: fill, atX: 6) == alone)
  }

  @Test("the full-width label fills the width it is given")
  func fullWidth() throws {
    for work in [ButtonWork.idle, .working, .done] {
      let size = try Rendered(Self.button(.titleOnly, .headline, controlSize: .large, work: work), width: 320).size
      #expect(size == CGSize(width: 320, height: 50), "\(work)")
    }
  }
}
