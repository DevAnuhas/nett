import SwiftUI
import Testing

@testable import NettKit

/// Review of #117, 10 Dec 2026: at the largest text on a 375 pt phone, "Add a passkey" broke inside
/// "passkey": the icon's column, scaled with the text, took the width the word needed. At
/// accessibility sizes the label leaves the icon out, so every word has the button's full width.
/// macOS ignores `dynamicTypeSize` for text styles, but the environment value reaches the label, so
/// an explicit 53 pt font (iOS's largest body size) stands in for the large text.
@MainActor
@Suite("Design: a button's title has the full width at accessibility sizes")
struct WorkingLabelIconTests {
  static let title = "Add a passkey"
  static let icon = "person.badge.key.fill"

  @Test("the icon is left out at the accessibility sizes and only there")
  func iconBySize() {
    let without = DynamicTypeSize.allCases.filter { WorkingLabel.icon(Self.icon, at: $0) == nil }
    #expect(without == [.accessibility1, .accessibility2, .accessibility3, .accessibility4, .accessibility5])
    #expect(WorkingLabel.icon(Self.icon, at: .large) == Self.icon)
    #expect(WorkingLabel.icon(Self.icon, at: .xxxLarge) == Self.icon, "the largest standard size keeps it")
    #expect(WorkingLabel.icon(nil, at: .large) == nil)
  }

  @Test("at an accessibility size the label lays out as its title alone, in every state")
  func titleAlone() throws {
    let font = Font.system(size: 53, weight: .semibold)
    for work in [ButtonWork.idle, .working, .done] {
      for width: CGFloat? in [nil, 300, 220] {
        func label(_ icon: String?) -> some View {
          WorkingLabel(Self.title, systemImage: icon).font(font).buttonWork(work).dynamicTypeSize(.accessibility5)
        }
        let withIcon = try Rendered(label(Self.icon), width: width).size
        let titleOnly = try Rendered(label(nil), width: width).size
        #expect(withIcon == titleOnly, "\(work), width \(width.map { "\($0)" } ?? "ideal")")
      }
    }
  }

  @Test("at a standard size the icon keeps its place beside the title")
  func iconBeside() throws {
    func label(_ icon: String?) -> some View {
      WorkingLabel(Self.title, systemImage: icon).font(.system(size: 17)).dynamicTypeSize(.large)
    }
    let withIcon = try Rendered(label(Self.icon)).size
    let titleOnly = try Rendered(label(nil)).size
    #expect(withIcon.width > titleOnly.width)
  }
}
