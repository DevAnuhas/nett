import Testing

@testable import NettKit

@Suite("Design: status colours reach AA in light mode")
struct StatusRoleTests {
  /// White (list rows, `secondarySystemGroupedBackground`) and `systemGroupedBackground` (#F2F2F7).
  static let backgrounds: [UInt32] = [0xFFFFFF, 0xF2F2F7]

  @Test("every status colour is at least 4.5:1 on the light backgrounds", arguments: StatusRole.allCases)
  func contrast(_ role: StatusRole) {
    for background in Self.backgrounds {
      #expect(StatusRole.contrast(role.lightHex, background) >= 4.5, "\(role) on \(String(background, radix: 16))")
    }
  }

  @Test("the contrast formula matches WCAG's known values")
  func formula() {
    #expect(StatusRole.contrast(0x000000, 0xFFFFFF) == 21)
    #expect(StatusRole.contrast(0xFFFFFF, 0xFFFFFF) == 1)
    #expect(abs(StatusRole.contrast(0x777777, 0xFFFFFF) - 4.48) < 0.01)
    #expect(StatusRole.contrast(0x34C759, 0xF2F2F7) < 3, "why the system green is not used in light mode")
  }
}
