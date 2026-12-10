import SwiftUI
import Testing

@testable import NettKit

@MainActor
@Suite("Design: secondary action geometry")
struct SecondaryButtonGeometryTests {
  private func style(fill: UInt32 = 0xFFFFFF, danger: UInt32 = StatusRole.danger.lightHex) -> SecondaryButtonStyle {
    SecondaryButtonStyle(fill: Color(rgb: fill), border: .gray, destructive: Color(rgb: danger))
  }

  @Test("short labels keep a full target and a spinner keeps the same frame", arguments: [false, true])
  func keepsItsFrame(withIcon: Bool) throws {
    var sizes: [CGSize] = []
    for work in [ButtonWork.idle, .working, .done] {
      let button = Button {} label: {
        WorkingLabel("OK", systemImage: withIcon ? "checkmark" : nil)
      }
      .buttonStyle(style())
      .buttonWork(work)
      let image = try Rendered(button)
      #expect(image.size.width >= ControlSpacing.minimumTarget)
      #expect(image.size.height >= ControlSpacing.minimumTarget)
      sizes.append(image.size)
    }
    #expect(sizes.allSatisfy { $0 == sizes.first })
  }

  @Test("answers in a card are as tall as they are alone: a wrapped one keeps its padding")
  func wrappedLabelIsNotSqueezed() throws {
    let titles = ["File 12 payments from Sample Cafe as Groceries and save it as a rule", "Rs 250.00 at SAMPLE CAFE", "None of these"]
    func answer(_ title: String) -> some View {
      Button {} label: { Text(title).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading) }
        .buttonStyle(style())
    }
    let alone = try titles.flatMap { try Rendered(answer($0), width: 150).runs(of: 0xFFFFFF, atX: 6) }
    let card = try Rendered(questionCard(buttons: ForEach(titles, id: \.self) { answer($0) }), width: 150)
    #expect(alone.count == titles.count)
    #expect(alone[0] > alone[2], "the first answer wraps")
    #expect(card.runs(of: 0xFFFFFF, atX: 6) == alone)
  }

  @Test("work and retry wording reserve one frame at compact widths")
  func changingWordsKeepFrame() throws {
    for icon: String? in [nil, "person.badge.key.fill"] {
      let pending = SignInModel.passkeyPendingTitle
      let idle = try Rendered(
        Button {} label: { WorkingLabel("Sign in with a passkey", systemImage: icon, sizingTitle: pending) }
          .buttonStyle(style()), width: 118)
      let busy = try Rendered(
        Button {} label: { WorkingLabel(pending, systemImage: icon, sizingTitle: pending) }
          .buttonStyle(style()).buttonWork(.working), width: 118)
      #expect(idle.size == busy.size)
    }
  }

  @Test("the card surface keeps standard and destructive labels and spinner tint readable")
  func readableColors() throws {
    for (scheme, card, accent, danger) in [
      (ColorScheme.light, UInt32(0xFFFFFF), AccentRole.accent.lightHex, StatusRole.danger.lightHex),
      (ColorScheme.dark, UInt32(0x0E1512), AccentRole.accent.darkHex, UInt32(0xFF453A)),
    ] {
      for role: ButtonRole? in [nil, .destructive] {
        let button = Button(role: role, action: {}) {
          HStack(spacing: 0) {
            Rectangle().fill(.foreground).frame(width: 20, height: 20)
            Rectangle().fill(.tint).frame(width: 20, height: 20)
          }
        }
        .buttonStyle(style(fill: card, danger: danger))
        .buttonWork(.working)
        .disabled(true)
        .tint(Color(rgb: accent))
        let image = try Rendered(button, scheme: scheme)
        let text = try #require(image.color(atPoint: 23, 22))
        let spinnerTint = try #require(image.color(atPoint: 43, 22))
        let surface = try #require(image.color(atPoint: 7, 22))
        let expected = role == .destructive ? danger : accent
        #expect(surface == card)
        #expect(text == expected)
        #expect(spinnerTint == expected)
        #expect(WCAG.contrast(text, surface) >= 4.5)
      }
    }
  }
}
