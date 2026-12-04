import SwiftUI
import Testing

@testable import NettKit

/// Defect 1 (first install): white text on the mint fill. Renders the primary style and reads its
/// pixels: the fill is the accent, and everything the label draws (text, symbols through the
/// foreground style, spinners through the tint) is the on-accent colour, in light and dark mode.
@Suite("Design: the primary button draws its label in the on-accent colour")
@MainActor
struct PrimaryButtonColorTests {
  enum Appearance: CaseIterable, CustomTestStringConvertible {
    case light, dark

    var scheme: ColorScheme { self == .light ? .light : .dark }
    var fill: UInt32 { self == .light ? AccentRole.accent.lightHex : AccentRole.accent.darkHex }
    var onFill: UInt32 { self == .light ? AccentRole.onAccent.lightHex : AccentRole.onAccent.darkHex }
    var testDescription: String { "\(self)" }
  }

  static func style(_ appearance: Appearance) -> PrimaryButtonStyle {
    PrimaryButtonStyle(fill: Color(rgb: appearance.fill), onFill: Color(rgb: appearance.onFill))
  }

  /// Two 20 pt squares filled with what the label inherits: the foreground style (text and SF
  /// Symbols) and the tint (`ProgressView`'s spinner colour).
  static func probe(_ appearance: Appearance, work: ButtonWork = .idle, enabled: Bool = true) -> some View {
    Button(action: {}) {
      HStack(spacing: 0) {
        Rectangle().fill(.foreground).frame(width: 20, height: 20)
        Rectangle().fill(.tint).frame(width: 20, height: 20)
      }
    }
    .buttonStyle(style(appearance))
    .buttonWork(work)
    .disabled(!enabled)
    .tint(.blue)  // the app's tint is the accent: the label must not inherit it.
  }

  @Test("label foreground and spinner tint are on-accent, the fill is the accent", arguments: Appearance.allCases)
  func probeColors(_ appearance: Appearance) throws {
    // Layout: 20 pt padding, the two squares, 20 pt padding; 44 pt tall, squares centred.
    for work in [ButtonWork.idle, .working, .done] {
      let image = try Rendered(Self.probe(appearance, work: work), scheme: appearance.scheme)
      #expect(image.size == CGSize(width: 80, height: 44))
      let foreground = image.color(atPoint: 30, 22)
      let tint = image.color(atPoint: 50, 22)
      let fill = image.color(atPoint: 8, 22)
      #expect(foreground == appearance.onFill, "\(work) foreground \(hex(foreground))")
      #expect(tint == appearance.onFill, "\(work) tint \(hex(tint))")
      #expect(fill == appearance.fill, "\(work) fill \(hex(fill))")
    }
  }

  @Test("real text and symbols are drawn in on-accent on the accent", arguments: Appearance.allCases)
  func textColors(_ appearance: Appearance) throws {
    for (title, icon) in [("Record Rs 4,500.00 counted", nil), ("Add a passkey", "person.badge.key.fill")] as [(String, String?)] {
      for work in [ButtonWork.idle, .done] {
        let button = Button(action: {}) { WorkingLabel(title, systemImage: icon) }
          .buttonStyle(Self.style(appearance))
          .buttonWork(work)
        let image = try Rendered(button, scheme: appearance.scheme)
        #expect(image.dominantColor == appearance.fill, "\(title) \(work): fill \(hex(image.dominantColor))")
        #expect(image.contains(appearance.onFill), "\(title) \(work): no on-accent pixels")
        #expect(!image.contains(0xFFFFFF) || appearance.onFill == 0xFFFFFF, "\(title) \(work): white text on the accent")
      }
    }
  }

  @Test("disabled and idle: the system's disabled look, not the accent", arguments: Appearance.allCases)
  func disabled(_ appearance: Appearance) throws {
    let image = try Rendered(Self.probe(appearance, enabled: false), scheme: appearance.scheme)
    let fill = image.color(atPoint: 8, 22)
    let foreground = image.color(atPoint: 30, 22)
    #expect(fill != appearance.fill, "disabled fill \(hex(fill))")
    #expect(foreground != appearance.onFill, "disabled label \(hex(foreground))")
  }

  @Test("working and done stay the accent although the button is disabled")
  func busyKeepsAccent() {
    #expect(PrimaryButtonLook(isEnabled: true, work: .idle) == .accent)
    #expect(PrimaryButtonLook(isEnabled: false, work: .idle) == .unavailable)
    #expect(PrimaryButtonLook(isEnabled: false, work: .working) == .accent)
    #expect(PrimaryButtonLook(isEnabled: false, work: .done) == .accent)
  }

  @Test("pressed dims the whole button, colours unchanged underneath")
  func pressed() throws {
    let face = PrimaryButtonFace(
      isPressed: true, fill: Color(rgb: AccentRole.accent.darkHex), onFill: Color(rgb: AccentRole.onAccent.darkHex)
    ) {
      Text("Continue")
    }
    let image = try Rendered(face.background(Color.black), scheme: .dark)
    let expected = Self.mix(AccentRole.accent.darkHex, over: 0x000000, opacity: PrimaryButtonMetrics.pressedOpacity)
    let fill = try #require(image.color(atPoint: 8, 22))
    #expect(Rendered.close(fill, expected), "pressed fill \(hex(fill)), expected \(hex(expected))")
  }

  /// `color` at `opacity` over an opaque `background`, per sRGB channel (as SwiftUI composites).
  static func mix(_ color: UInt32, over background: UInt32, opacity: Double) -> UInt32 {
    [16, 8, 0].reduce(0) { result, shift in
      let (c, b) = (Double((color >> shift) & 0xFF), Double((background >> shift) & 0xFF))
      return result | UInt32((c * opacity + b * (1 - opacity)).rounded()) << shift
    }
  }
}

@Suite("Design: ButtonWork")
struct ButtonWorkTests {
  @Test("working(when:) is working only while the flag is set")
  func workingWhen() {
    #expect(ButtonWork.working(when: true) == .working)
    #expect(ButtonWork.working(when: false) == .idle)
  }

  @Test("VoiceOver hears the state after the label")
  func spoken() {
    #expect(ButtonWork.idle.spokenValue == "")
    #expect(ButtonWork.working.spokenValue == "In progress")
    #expect(ButtonWork.done.spokenValue == "Done")
  }
}
