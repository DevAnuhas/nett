import Foundation
import Testing

/// Review of #117, 10 Dec 2026: the bottom primaries of the account and person screens were drawn on
/// `.background(Color.palette.page)`. A colour (any `ShapeStyle`) background runs into the safe area
/// by default, and a pushed screen's bottom safe area is the space the floating tab bar sits in, so
/// the page colour was drawn behind the bar, against the owner's rule (D-126). Every bottom footer of
/// a screen under the tab bar stops its background at its own edge (`ignoresSafeAreaEdges: []`).
///
/// The screens under the bar are the tab roots (`MainTabView.root(_:)`) and every pushed route's
/// screen (`RouteDestination`). Their sheets, named `…Sheet`, keep the system's look: no bar is there.
@Suite("Shell: a pushed screen's footer draws nothing under the tab bar")
struct TabBarFooterScanTests {
  /// Every `…Screen(` that `RouteDestination` pushes or `MainTabView` puts at a tab's root.
  static func screensUnderTheBar() throws -> Set<String> {
    let routes = try UXAuditSource.file("Nett/App/RouteDestinations.swift")
    let pushed = try UXAuditSource.view("RouteDestination", in: routes)
    let shell = try UXAuditSource.file("Nett/App/MainTabView.swift")
    let roots = try UXAuditSource.function("root", in: shell)
    return Set([pushed, roots].flatMap { code in screenCalls(in: code) })
  }

  static func screenCalls(in code: String) -> [String] {
    guard let regex = try? NSRegularExpression(pattern: #"\b[A-Z][A-Za-z0-9]*Screen(?=\()"#) else { return [] }
    return regex.matches(in: code, range: NSRange(code.startIndex..., in: code)).compactMap {
      Range($0.range, in: code).map { String(code[$0]) }
    }
  }

  /// What a footer draws: the inset's own code and the computed members of its struct it names (a
  /// footer is often `{ primaryAction }`, a property declared further down). A member counts when
  /// its body opens on the line that declares it (`var primaryAction: some View {`), so a stored
  /// property is never mistaken for one.
  static func footerCode(_ inset: Range<Int>, in owner: SwiftSource.Declaration, of source: SwiftSource) -> String {
    let code = source.text(inset)
    var drawn = [code]
    for name in Set(identifiers(in: code)) {
      for declaration in source.matches(#"\b(?:var|func)\s+\#(name)\b"#) where owner.span.contains(declaration.lowerBound) {
        guard
          let end = source.code[declaration.upperBound...].firstIndex(where: { $0 == UInt8(ascii: "{") || $0 == UInt8(ascii: "\n") }),
          source.code[end] == UInt8(ascii: "{"), owner.span.contains(end)
        else { continue }
        drawn.append(source.text(declaration.lowerBound..<source.skipCall(from: end)))
      }
    }
    return drawn.joined(separator: "\n")
  }

  /// The lower-case names in `code` that are not members of something (`primaryAction`, not
  /// `.bottom`).
  static func identifiers(in code: String) -> [String] {
    guard let regex = try? NSRegularExpression(pattern: #"(?<![A-Za-z0-9_.$])[a-z][A-Za-z0-9_]*"#) else { return [] }
    return regex.matches(in: code, range: NSRange(code.startIndex..., in: code)).compactMap {
      Range($0.range, in: code).map { String(code[$0]) }
    }
  }

  /// Every `.background(<style>)` in `code` (not `.background { … }`, a view, which keeps to its
  /// own frame) that does not say which safe-area edges it ignores.
  static func backgroundsIntoTheSafeArea(_ code: String) -> [String] {
    let source = SwiftSource(path: "footer", text: code)
    return source.matches(#"\.background(?=\()"#).map { source.text($0.lowerBound..<source.skipCall(from: $0.upperBound)) }
      .filter { !$0.contains("ignoresSafeAreaEdges: []") }
  }

  @Test("the screens under the bar are found: the four tab roots and the pushed routes")
  func screensFound() throws {
    let screens = try Self.screensUnderTheBar()
    #expect(screens.isSuperset(of: ["HomeScreen", "TimelineScreen", "QuestionsScreen", "MoreScreen"]))
    #expect(screens.isSuperset(of: ["AccountDetailScreen", "PersonScreen", "SettingsScreen", "NotificationsScreen"]))
  }

  @Test("every bottom footer of a screen under the bar stops its background at its own edge")
  func footersStopAtTheirEdge() throws {
    let screens = try Self.screensUnderTheBar()
    let files = try SwiftSource.files(in: ["Nett"]).filter { file in
      file.structs.contains { screens.contains($0.name) }
    }
    var checked: Set<String> = []
    for file in files {
      let owners = file.structs.filter { !$0.name.hasSuffix("Sheet") }
      for inset in file.spans(of: #"\.safeAreaInset(?=\(edge: \.bottom)"#) {
        // The innermost struct the footer is written in; a sheet's footer is the system's sheet's.
        guard let owner = file.structs.filter({ $0.span.contains(inset.lowerBound) }).min(by: { $0.span.count < $1.span.count }),
          owners.contains(where: { $0.name == owner.name })
        else { continue }
        let code = Self.footerCode(inset, in: owner, of: file)
        if code.contains(".background") { checked.insert(owner.name) }
        for background in Self.backgroundsIntoTheSafeArea(code) {
          Issue.record(
            "\(file.path):\(file.line(at: inset.lowerBound)): \(owner.name)'s footer draws \(background) under the tab bar; add ignoresSafeAreaEdges: []")
        }
      }
    }
    #expect(checked.isSuperset(of: ["AccountDetail", "Person"]), "the account and person footers were scanned: \(checked)")
  }

  @Test("the scan sees a colour background, through a footer's property, and passes one kept to its edge")
  func scanItself() {
    #expect(Self.backgroundsIntoTheSafeArea(".padding(16).background(Color.palette.page)") == [".background(Color.palette.page)"])
    #expect(Self.backgroundsIntoTheSafeArea(".background(.bar)") == [".background(.bar)"])
    #expect(Self.backgroundsIntoTheSafeArea(".background(Color.palette.page, ignoresSafeAreaEdges: [])").isEmpty)
    #expect(Self.backgroundsIntoTheSafeArea(".background { Color.clear }").isEmpty)
    let screen = SwiftSource(
      path: "Sample.swift",
      text: """
        struct Sample: View {
          var body: some View {
            List {}.safeAreaInset(edge: .bottom) { footer }
          }
          @ViewBuilder private var footer: some View {
            Button("Go") {}.padding(16).background(.bar)
          }
        }
        """)
    let owner = screen.structs[0]
    let inset = screen.spans(of: #"\.safeAreaInset(?=\(edge: \.bottom)"#)[0]
    #expect(Self.backgroundsIntoTheSafeArea(Self.footerCode(inset, in: owner, of: screen)) == [".background(.bar)"])
  }
}
