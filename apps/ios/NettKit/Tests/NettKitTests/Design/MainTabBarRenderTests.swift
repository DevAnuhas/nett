import CoreGraphics
import SwiftUI
import Testing

@testable import NettKit

/// The bottom bar as SwiftUI draws it (owner, UI3, 4 Dec 2026), rendered with `ImageRenderer` on
/// macOS: each tab in its slot of the pill, the + in its own circle beside it, nothing in the gap.
///
/// Liquid Glass draws nothing here (and hides what it is applied to), so the bar is drawn without
/// it (`mainTabBarDrawsGlass`) over stand-in shapes from `MainTabBarLayout`; the icons, names,
/// badge, selection and + are the real view. With
/// `NETT_RENDER_DIR` set, each case is also written as a PNG for review (`RenderArchive`).
@MainActor
@Suite("Design: main tab bar render")
struct MainTabBarRenderTests {
  /// The app's palette for one appearance (dark: the owner's "Deep forest"; light: system).
  struct Look {
    let scheme: ColorScheme
    let page: UInt32
    let surface: UInt32
    let border: UInt32
    let accent: UInt32
    let onAccent: UInt32
    let item: UInt32

    static let dark = Look(
      scheme: .dark, page: 0x070C0A, surface: 0x141D19, border: 0x1E2923, accent: 0x86E3A8, onAccent: 0x06130C,
      item: 0xE8EFEA)
    static let light = Look(
      scheme: .light, page: 0xF2F2F7, surface: 0xFFFFFF, border: 0xC6C6C8, accent: 0x187A42, onAccent: 0xFFFFFF,
      item: 0x000000)
    static let both = [light, dark]

    var name: String { scheme == .dark ? "dark" : "light" }
    var colors: MainTabBar.Colors {
      MainTabBar.Colors(accent: Color(rgb: accent), onAccent: Color(rgb: onAccent), item: Color(rgb: item))
    }
  }

  /// The bar over stand-ins for its glass, `width` points wide.
  struct Composition: View {
    let width: CGFloat
    let look: Look
    var selection: Router.Tab = .home
    var badge = 0

    var body: some View {
      let layout = MainTabBarLayout(width: width)
      ZStack(alignment: .topLeading) {
        Color(rgb: look.page)
        Capsule()
          .fill(Color(rgb: look.surface))
          .overlay(Capsule().strokeBorder(Color(rgb: look.border), lineWidth: 0.5))
          .frame(width: layout.pill.width, height: layout.pill.height)
          .offset(x: layout.pill.minX, y: layout.pill.minY)
        Circle()
          .fill(Color(rgb: look.surface))
          .overlay(Circle().strokeBorder(Color(rgb: look.border), lineWidth: 0.5))
          .frame(width: layout.add.width, height: layout.add.height)
          .offset(x: layout.add.minX, y: layout.add.minY)
        MainTabBar(selection: selection, questionsBadge: badge, colors: look.colors, select: { _ in }, add: {})
          .environment(\.mainTabBarDrawsGlass, false)
          .frame(width: width)
      }
      .frame(width: width, height: MainTabBarLayout.height)
    }
  }

  /// The bottom of a phone screen, schematically: rows of content, the bar, and below it the home
  /// indicator's safe area (or, on a Home button iPhone, the bar's own clearance). For review only.
  struct PhoneBottom: View {
    let width: CGFloat
    let look: Look
    let safeAreaBottom: CGFloat

    var body: some View {
      VStack(spacing: 0) {
        VStack(spacing: 8) {
          ForEach(0..<3, id: \.self) { _ in
            RoundedRectangle(cornerRadius: 12).fill(Color(rgb: look.surface)).frame(height: 52)
          }
        }
        .padding(16)
        Composition(width: width, look: look, selection: .home, badge: 7)
        Color(rgb: look.page)
          .frame(height: safeAreaBottom + MainTabBarLayout.bottomPadding(safeAreaBottom: safeAreaBottom))
          .overlay(alignment: .bottom) {
            if safeAreaBottom > 0 {
              Capsule().fill(Color(rgb: look.item)).frame(width: 134, height: 5).padding(.bottom, 8)
            }
          }
      }
      .frame(width: width)
      .background(Color(rgb: look.page))
    }
  }

  @Test("each tab in its slot, the + in its circle, the gap empty: every width, light and dark", arguments: MainTabBarLayoutTests.widths)
  func geometry(_ width: CGFloat) throws {
    let layout = MainTabBarLayout(width: width)
    for look in Look.both {
      let view = Composition(width: width, look: look)
      let image = try Rendered(view, scheme: look.scheme)
      #expect(image.size == CGSize(width: width, height: MainTabBarLayout.height), "\(look.name) \(width)")

      // Home is selected (accent); the others are drawn in the item colour, each in its own slot.
      #expect(image.contains(look.accent, in: layout.item(0)), "\(look.name) \(width): Home not in the accent")
      for index in 1..<4 {
        #expect(image.contains(look.item, in: layout.item(index)), "\(look.name) \(width): tab \(index) missing")
      }
      // The + is the accent, centred in its circle.
      let plus = image.points(of: look.accent, in: layout.add, tolerance: 8)
      #expect(!plus.isEmpty, "\(look.name) \(width): no +")
      if !plus.isEmpty {
        let centre = CGPoint(
          x: plus.map(\.x).reduce(0, +) / CGFloat(plus.count), y: plus.map(\.y).reduce(0, +) / CGFloat(plus.count))
        #expect(abs(centre.x - layout.add.midX) < 1.5 && abs(centre.y - layout.add.midY) < 1.5, "+ at \(centre)")
      }
      // Nothing of the bar is drawn in the gap: it shows the page.
      let gap = CGRect(x: layout.pill.maxX + 1, y: 0, width: MainTabBarLayout.gap - 2, height: MainTabBarLayout.height)
      #expect(image.isAll(look.page, in: gap), "\(look.name) \(width): something is drawn in the gap")

      try RenderArchive.save(view, name: "tabbar-\(Int(width))-\(look.name)", scheme: look.scheme)
    }
  }

  @Test("only the selected tab is in the accent", arguments: Router.Tab.allCases)
  func selection(_ tab: Router.Tab) throws {
    let layout = MainTabBarLayout(width: 393)
    for look in Look.both {
      let image = try Rendered(Composition(width: 393, look: look, selection: tab), scheme: look.scheme)
      for (index, other) in Router.Tab.allCases.enumerated() {
        #expect(
          image.contains(look.accent, in: layout.item(index), tolerance: 8) == (other == tab),
          "\(look.name): \(other) with \(tab) selected")
      }
    }
  }

  @Test("the Questions badge stays on Questions, also as 99+ at the narrowest width", arguments: [320, 393] as [CGFloat])
  func badge(_ width: CGFloat) throws {
    let layout = MainTabBarLayout(width: width)
    for look in Look.both {
      for count in [7, 120] {
        let view = Composition(width: width, look: look, selection: .home, badge: count)
        let image = try Rendered(view, scheme: look.scheme)
        #expect(image.contains(look.accent, in: layout.item(2), tolerance: 8), "\(look.name) \(count): no badge")
        for index in [1, 3] {
          #expect(!image.contains(look.accent, in: layout.item(index), tolerance: 8), "\(look.name) \(count): badge spills")
        }
        try RenderArchive.save(view, name: "tabbar-\(Int(width))-badge-\(count)-\(look.name)", scheme: look.scheme)
      }
      let none = try Rendered(Composition(width: width, look: look, selection: .home, badge: 0), scheme: look.scheme)
      #expect(!none.contains(look.accent, in: layout.item(2), tolerance: 8), "\(look.name): a badge at 0")
    }
  }

  @Test("review renders: the bottom of a phone at SE, 6.1\" and Pro Max widths")
  func phoneBottoms() throws {
    for (width, inset) in [(375, 0), (393, 34), (440, 34), (320, 0)] as [(CGFloat, CGFloat)] {
      for look in Look.both {
        let view = PhoneBottom(width: width, look: look, safeAreaBottom: inset)
        let image = try Rendered(view, scheme: look.scheme)
        #expect(image.size.width == width)
        try RenderArchive.save(view, name: "phone-bottom-\(Int(width))-\(look.name)", scheme: look.scheme)
      }
    }
  }
}
