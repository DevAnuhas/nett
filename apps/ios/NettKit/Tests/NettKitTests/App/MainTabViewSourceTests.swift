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

  @Test("the system tab bar is hidden on each stack, its root and every pushed screen")
  func systemBarHidden() throws {
    let source = try Self.source()
    #expect(source.matches(#"\.toolbarVisibility\(\.hidden, for: \.tabBar\)"#).count == 3)
  }

  @Test("each root and pushed scroll viewport precedes a shared row with physical clearance")
  func bottomViewport() throws {
    let source = try Self.source()
    let stackLayout = try #require(source.spans(of: #"VStack(?=\(spacing: 0\))"#).first)
    let tabViewport = try #require(source.spans(of: #"TabView(?=\(selection:)"#).first)
    let controlRow = try #require(source.spans(of: #"MainTabBar(?=\(router:)"#).first)
    let viewportModifiers = source.text(tabViewport.upperBound..<source.skipModifiers(from: tabViewport.upperBound))
    let rowModifiers = source.text(controlRow.upperBound..<source.skipModifiers(from: controlRow.upperBound))
    #expect(stackLayout.contains(tabViewport.lowerBound))
    #expect(stackLayout.contains(controlRow.lowerBound))
    #expect(tabViewport.upperBound < controlRow.lowerBound)
    #expect(viewportModifiers.contains(".frame(maxWidth: .infinity, maxHeight: .infinity)"))
    #expect(viewportModifiers.contains(".scrollEdgeEffectHidden(true, for: .bottom)"))
    #expect(rowModifiers.contains(".padding(.top, MainTabBarLayout.contentClearance)"))
    #expect(rowModifiers.contains(".padding(.bottom, MainTabBarLayout.bottomPadding(safeAreaBottom: bottomSafeArea))"))
  }

  @Test("the native tab items share their width and Add has the same vertical centre")
  func stableNativeBar() throws {
    let bar = try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/MainTabBar.swift" })
    #expect(bar.matches(#"HStack\(alignment: \.center, spacing: MainTabBarLayout\.gap\)"#).count == 1)
    #expect(bar.matches(#"itemPositioning = \.centered"#).count == 1)
    #expect(bar.matches(#"let slotWidth = MainTabBarLayout\.itemWidth\(barWidth: bounds\.width"#).count == 1)
    #expect(bar.matches(#"\{\s*itemWidth = slotWidth\s*\}"#).count == 1)
    #expect(bar.matches(#"UIImage\.SymbolConfiguration\(pointSize: MainTabBarLayout\.iconSize"#).count == 1)
    #expect(bar.matches(#"titlePositionAdjustment = UIOffset\(horizontal: 0, vertical: MainTabBarLayout\.titleOffset\)"#).count == 1)
    #expect(bar.matches(#"Button\(action: router\.showAdd\)"#).count == 1)
    #expect(bar.matches(#"-> UITabBar"#).count == 1)
    #expect(bar.matches(#"func tabBar\(_ tabBar: UITabBar, didSelect item: UITabBarItem\)"#).count == 1)
  }

  @Test("the bottom edge has no backdrop outside the controls")
  func noBackdrop() throws {
    let shell = try Self.source()
    let bar = try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/MainTabBar.swift" })
    #expect(shell.matches(#"\.scrollEdgeEffectHidden\(true, for: \.bottom\)"#).count == 1)
    let more = try #require(shell.matches(#"struct MoreScreen:"#).first)
    let backdrop = #"\.safeAreaBar\(|Gradient\(|\.blur\(|\.background(?:\s*\{|\()|\.overlay(?:\s*\{|\()"#
    #expect(shell.matches(backdrop).allSatisfy { $0.lowerBound > more.lowerBound })
    #expect(bar.matches(backdrop).isEmpty)
    let add = try #require(bar.buttonCalls.first { $0.call.contains("router.showAdd") })
    #expect(bar.matches(#"\.glassEffect\("#).count == 1)
    #expect(add.modifiers.contains(".glassEffect(.regular.interactive(), in: .circle)"))
  }
}
