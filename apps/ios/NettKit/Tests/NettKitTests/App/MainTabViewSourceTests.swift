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
    #expect(source.matches(#"\.safeAreaBar\(edge: \.bottom\)"#).count == 1)
  }

  @Test("the bar lives outside the stack and Add is a separate Button")
  func stableNativeBar() throws {
    let main = try Self.source()
    let outerBar = try #require(main.matches(#"\.safeAreaBar\(edge: \.bottom\)\s*\{\s*if !keyboardShown \{\s*MainTabBar\("#).first)
    let stack = try #require(main.matches(#"private func stack\("#).first)
    #expect(outerBar.lowerBound < stack.lowerBound)
    let bar = try #require(try SwiftSource.files(in: ["Nett/App"]).first { $0.path == "Nett/App/MainTabBar.swift" })
    #expect(bar.matches(#"Button\(action: router\.showAdd\)"#).count == 1)
    #expect(bar.matches(#"-> UITabBar"#).count == 1)
    #expect(bar.matches(#"func tabBar\(_ tabBar: UITabBar, didSelect item: UITabBarItem\)"#).count == 1)
  }
}
