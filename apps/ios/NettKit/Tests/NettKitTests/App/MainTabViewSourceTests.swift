import Testing

/// The app's tab view (`Nett/App/MainTabView.swift`, not compiled by `swift test`) read as source:
/// owner, UI3 (4 Dec 2026). Four tabs from `Router.Tab`, none with a role (a search tab would draw
/// a detached circle that can be selected and can search), the system tab bar hidden on every
/// screen of every stack, and the + wired to the Add sheet.
@Suite("Shell: the tab view's source (UI3)")
struct MainTabViewSourceTests {
  static func source() throws -> SwiftSource {
    try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/MainTabView.swift" })
  }

  /// Every `Tab(` in the app's code (not `TabView(`, not `Router.Tab`).
  static func tabCalls(_ source: SwiftSource) -> [String] {
    source.matches(#"(?<![A-Za-z0-9_.])Tab(?=\s*\()"#).map { source.text($0.lowerBound..<source.skipCall(from: $0.upperBound)) }
  }

  @Test("one Tab, repeated for each Router.Tab, with no role")
  func tabsFromRouter() throws {
    let source = try Self.source()
    let tabs = Self.tabCalls(source)
    #expect(tabs.count == 1, "\(tabs)")
    #expect(source.matches(#"ForEach\(Router\.Tab\.allCases"#).count == 1)
    #expect(!tabs.contains { $0.contains("role:") })
  }

  /// (An Add tab cannot come back through the router either: `Router.Tab` has no such case.)
  @Test("no tab anywhere in the app has a role")
  func noRoleAnywhere() throws {
    for file in try SwiftSource.files(in: ["Nett"]) {
      for tab in Self.tabCalls(file) {
        #expect(!tab.contains("role:"), "\(file.path): \(tab)")
      }
    }
  }

  static func bar() throws -> SwiftSource {
    try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/MainTabBar.swift" })
  }

  @Test("the system tab bar is hidden on each stack, its root and every pushed screen")
  func systemBarHidden() throws {
    let source = try Self.source()
    // Once on the stack, once in the modifier every root and pushed screen takes.
    #expect(source.matches(#"\.toolbarVisibility\(\.hidden, for: \.tabBar\)"#).count == 2)
    #expect(source.matches(#"\.underTabBar\(clearance: clearance\)"#).count == 2)
    #expect(source.matches(#"root\(tab\)\s*\.underTabBar\("#).count == 1)
    #expect(source.matches(#"RouteDestination\(route: \$0\)\.underTabBar\("#).count == 1)
  }

  /// Owner, 9 Dec 2026: the bar had its own row under the screens, and the window showed through
  /// around it as a black band. It floats over the screens instead; nothing is drawn behind it.
  @Test("the bar floats over the tab view at the bottom, a set distance above the screen's edge")
  func floats() throws {
    let source = try Self.source()
    let tabView = try #require(source.spans(of: #"TabView(?=\(selection:)"#).first)
    let overlay = try #require(source.spans(of: #"\.overlay(?=\(alignment: \.bottom\))"#).first)
    let bar = try #require(source.spans(of: #"MainTabBar(?=\(router:)"#).first)
    let barModifiers = source.text(bar.upperBound..<source.skipModifiers(from: bar.upperBound))
    #expect(tabView.upperBound < overlay.lowerBound)
    #expect(overlay.lowerBound < bar.lowerBound)
    #expect(source.matches(#"VStack\(spacing: 0\)"#).isEmpty, "the bar is not a row under the screens")
    #expect(barModifiers.contains(".padding(.bottom, MainTabBarLayout.bottomGap(safeAreaBottom: windowInset))"))
    #expect(source.matches(#"let windowInset = bottomEdge\?\.windowInset \?\? 0"#).count == 1)
    #expect(barModifiers.contains(".ignoresSafeArea(.container, edges: .bottom)"))
    #expect(barModifiers.contains(".ignoresSafeArea(.keyboard, edges: .bottom)"))
  }

  /// Owner, 9 Dec 2026: the bar floated mid-screen. First keyboard notifications raced the layout,
  /// then a SwiftUI inset that grows by the keyboard's height under a view that ignores it.
  @Test("the bar is placed by the window's inset and the keyboard's guide, read from UIKit, never notifications")
  func placedFromTheWindow() throws {
    let source = try Self.source()
    #expect(source.matches(#"keyboardWill|keyboardDid|UIResponder\.keyboard|NotificationCenter"#).isEmpty)
    #expect(source.matches(#"onGeometryChange|safeAreaInsets"#).isEmpty, "no SwiftUI inset places the bar")
    #expect(source.matches(#"BottomEdgeReader \{ bottomEdge = \$0 \}"#).count == 1)
    // Hidden until the reader's first report and while a keyboard is up (`MainTabBarLayout.showsBar`).
    #expect(source.matches(#"@State private var bottomEdge: MainTabBarLayout\.BottomEdge\?"#).count == 1)
    #expect(source.matches(#"let barShown = MainTabBarLayout\.showsBar\(bottomEdge\)"#).count == 1)
    #expect(source.matches(#"isKeyboardUp"#).isEmpty, "the bar's showing is decided in one place")
    // The bar stays mounted: hidden, not removed, while a keyboard is up.
    #expect(source.matches(#"if !keyboard|if barShown|if !barShown"#).isEmpty)
    #expect(source.matches(#"\.opacity\(barShown \? 1 : 0\)"#).count == 1)
    #expect(source.matches(#"\.allowsHitTesting\(barShown\)"#).count == 1)
    #expect(source.matches(#"\.accessibilityHidden\(!barShown\)"#).count == 1)
    let reader = try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/BottomEdgeReader.swift" })
    #expect(reader.matches(#"window\.safeAreaInsets\.bottom"#).count == 1)
    #expect(reader.matches(#"keyboardLayoutGuide\.layoutFrame"#).count == 1)
  }

  /// Review of #117, 10 Dec 2026: the screens cleared the assumed 62 pt while the pill was drawn at
  /// the glass's measured height. The bar's height now lives here and the bar measures into it.
  @Test("every root and pushed screen, and the Undo toast, clear the bar by the layout's measure and its measured height")
  func clearance() throws {
    let source = try Self.source()
    #expect(source.matches(
      #"barShown \? MainTabBarLayout\.scrollClearance\(safeAreaBottom: windowInset, barHeight: barHeight\) : 0"#).count == 1)
    #expect(source.matches(#"@State private var barHeight = MainTabBarLayout\.barHeight"#).count == 1)
    #expect(source.matches(#"MainTabBar\(router: router, questionsBadge: shell\.questionsBadge, barHeight: \$barHeight\)"#).count == 1)
    let bar = try Self.bar()
    #expect(bar.matches(#"@Binding var barHeight: CGFloat"#).count == 1)
    #expect(bar.matches(#"@State private var barHeight"#).isEmpty, "one height, owned by the tab view")
    #expect(source.matches(#"safeAreaPadding\(\.bottom, clearance\)"#).count == 1)
    #expect(source.matches(#"\.undoSnackbarHost\(shell\.undo, bottomClearance: clearance\)"#).count == 1)
  }

  /// Owner, 9 Dec 2026: sliding across the tabs must lift the system's Liquid Glass bubble. Only the
  /// system's tab bar has it ("Liquid Glass comes from the system components; don't fake it",
  /// BUILDER-RULES), so the pill is a `UITabBar`, placed so the glass it draws fills the slot.
  @Test("the pill is the system's tab bar, placed by the layout so its glass fills its slot")
  func systemPill() throws {
    let bar = try Self.bar()
    #expect(bar.matches(#"UITabBar\(\)"#).count == 1)
    #expect(bar.matches(#"MainTabBarLayout\.systemBarFrame\("#).count == 1)
    #expect(bar.matches(#"func tabBar\(_ tabBar: UITabBar, didSelect item: UITabBarItem\)"#).count == 1)
    #expect(bar.matches(#"DragGesture\(|matchedGeometryEffect\("#).isEmpty, "no hand-drawn selection or slide")
    // The bar's frame reaches past its glass: only the glass takes touches.
    #expect(bar.matches(#"override func point\(inside point: CGPoint, with event: UIEvent\?\) -> Bool"#).count == 1)
  }

  @Test("Add is a glass button beside the pill, as tall as the pill's glass, wired to the Add sheet")
  func addButton() throws {
    let bar = try Self.bar()
    let add = try #require(bar.buttonCalls.first { $0.call.contains("router.showAdd") })
    #expect(bar.matches(#"HStack\(spacing: MainTabBarLayout\.gap\)"#).count == 1)
    #expect(bar.matches(#"\.glassEffect\("#).count == 1, "Add's; the pill's glass is the system bar's own")
    #expect(add.modifiers.contains(".glassEffect(.regular.interactive(), in: .circle)"))
    #expect(bar.matches(#"\.frame\(width: barHeight, height: barHeight\)"#).count == 1)
    #expect(bar.matches(#"\.frame\(height: barHeight\)"#).count == 1)
  }

  @Test("nothing is drawn behind the bar: no bar background, blur, fade or scroll edge effect")
  func noBackdrop() throws {
    let shell = try Self.source()
    let bar = try Self.bar()
    #expect(shell.matches(#"\.scrollEdgeEffectHidden\(true, for: \.bottom\)"#).count == 1)
    let more = try #require(shell.matches(#"struct MoreScreen:"#).first)
    // The background that reads the window's inset and the keyboard draws nothing: allowed.
    let backdrop = #"\.safeAreaBar\(|Gradient\(|\.blur\(|Material\b|\.background(?:\s*\{(?!\s*BottomEdgeReader\b)|\()"#
    #expect(shell.matches(backdrop).allSatisfy { $0.lowerBound > more.lowerBound })
    #expect(bar.matches(backdrop).isEmpty)
  }
}
