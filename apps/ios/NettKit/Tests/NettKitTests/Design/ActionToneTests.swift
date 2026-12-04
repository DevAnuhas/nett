import SwiftUI
import Testing

@testable import NettKit

/// The owner's rule (approved 4 Dec 2026): a red action label's icon is the same red, never the
/// mint accent. `ActionTone` gives title, icon and spinner one colour; these render it with
/// `ImageRenderer` on macOS (a List's own icon tint can only be seen on an iPhone).
@MainActor
@Suite("Design: action tone (red label, red icon)")
struct ActionToneTests {
  /// Distinct, opaque stand-ins: the system's destructive red and the dark-mode mint accent.
  static let red: UInt32 = 0xFF3B30
  static let mint: UInt32 = 0x86E3A8

  static func color(_ hex: UInt32) -> Color {
    Color(
      .sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255)
  }

  /// What a list row does to a label's icon and a spinner (they take the tint), and what the
  /// title takes (the foreground), drawn as two solid blocks.
  static func probe(_ role: ButtonRole?) -> some View {
    HStack(spacing: 0) {
      Rectangle().fill(.tint).frame(width: 20, height: 20)
      Rectangle().fill(.foreground).frame(width: 20, height: 20)
    }
    .actionTone(role, destructive: color(red))
    .tint(color(mint))
    .foregroundStyle(color(mint))
  }

  @Test("only a destructive role is the destructive tone")
  func mapping() {
    #expect(ActionTone(role: .destructive) == .destructive)
    #expect(ActionTone(role: nil) == .standard)
    #expect(ActionTone(role: .cancel) == .standard)
  }

  @Test("destructive: icon, spinner and title are all the red, even under the app's mint tint")
  func destructiveMatches() throws {
    let image = try Rendered(Self.probe(.destructive))
    #expect(Rendered.close(try #require(image.color(atPoint: 10, 10)), Self.red), "icon / spinner (tint)")
    #expect(Rendered.close(try #require(image.color(atPoint: 30, 10)), Self.red), "title (foreground)")
    #expect(!image.contains(Self.mint), "no mint beside red")
  }

  @Test("standard: the action is left as it is (the accent), as Change category is")
  func standardUntouched() throws {
    let image = try Rendered(Self.probe(nil))
    #expect(Rendered.close(try #require(image.color(atPoint: 10, 10)), Self.mint))
    #expect(!image.contains(Self.red))
  }

  @Test(
    "the two reported actions draw their title and symbol in the red, idle and working, light and dark",
    arguments: [("Undo rule", "arrow.uturn.backward"), ("This never happened", "xmark.circle")])
  func reportedActions(_ action: (title: String, symbol: String)) throws {
    for scheme in [ColorScheme.light, .dark] {
      for work in [ButtonWork.idle, .working] {
        let label = WorkingLabel(action.title, systemImage: action.symbol)
          .environment(\.buttonWork, work)
          .actionTone(.destructive, destructive: Self.color(Self.red))
          .tint(Self.color(Self.mint))
          .padding(4)
          .background(Color.white)
        let image = try Rendered(label, scheme: scheme)
        #expect(image.contains(Self.red, tolerance: 8), "\(action.title) \(work) \(scheme): no red")
        #expect(!image.contains(Self.mint, tolerance: 8), "\(action.title) \(work) \(scheme): mint beside red")
      }
    }
  }

  @Test("the tone never changes the label's size")
  func geometry() throws {
    let plain = try Rendered(WorkingLabel("Undo rule", systemImage: "arrow.uturn.backward"))
    let toned = try Rendered(
      WorkingLabel("Undo rule", systemImage: "arrow.uturn.backward").actionTone(.destructive, destructive: Self.color(Self.red)))
    #expect(plain.size == toned.size)
  }
}
