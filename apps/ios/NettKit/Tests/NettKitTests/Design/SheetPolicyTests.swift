import Foundation
import SwiftUI
import Testing

@testable import NettKit

/// Owner rule UI6 (4 Dec 2026): every sheet the app owns opens at the full available height, every
/// time (reopened, nested), never at a medium height with fields or options hidden until a swipe.
///
/// What runs here: the policy itself, scans of the app's source (one presenter, no detents of its
/// own, footers that reserve their space) and a render of the footer-over-keyboard composition the
/// sheets use. How iOS then presents a sheet can only be seen on an iPhone.
@MainActor
@Suite("Design: app-owned sheets open at full height")
struct SheetPolicyTests {
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared"]
  static func sources() throws -> [SwiftSource] { try SwiftSource.files(in: folders) }
  static func source(_ path: String) throws -> SwiftSource {
    try #require(try sources().first { $0.path == path }, "\(path) is gone")
  }

  // MARK: The policy

  @Test("one detent, the large one: every opening starts there and there is nothing else to select")
  func largeOnly() {
    #expect(SheetPolicy.detents == [.large])
    #expect(!SheetPolicy.detents.contains(.medium))
  }

  // MARK: Source scans

  @Test("every app sheet is presented by nettSheet: no raw .sheet, no detents of its own, no detent selection")
  func onePresenter() throws {
    var problems: [String] = []
    for source in try Self.sources() {
      for (pattern, rule) in [
        (#"\.sheet\s*\("#, "a raw .sheet: use .nettSheet (full height, UI6)"),
        (#"\bpresentationDetents\b"#, "detents outside the shared policy (SheetPolicy)"),
        (#"\bPresentationDetent\b"#, "a detent value or selection outside the shared policy"),
        (#"\.fullScreenCover\b"#, "a full-screen cover: sheets stay the normal rounded sheet"),
      ] {
        for match in source.matches(pattern) {
          let line = source.line(at: match.lowerBound)
          // The camera is the system's picker (UIImagePickerController), which needs a full-screen cover.
          if pattern.contains("fullScreenCover"), source.path == "Nett/Features/Add/ReceiptForm.swift" { continue }
          problems.append("\(source.path):\(line): \(rule)")
        }
      }
    }
    #expect(problems.isEmpty, "\n\(problems.joined(separator: "\n"))")
  }

  @Test("the scan catches a medium sheet, a detent selection and a raw sheet")
  func scanCatches() {
    let bad = SwiftSource(
      path: "Nett/Bad.swift",
      text: """
        struct Bad: View {
          @State var detent = PresentationDetent.large
          var body: some View {
            Text("x").sheet(isPresented: $shown) { Text("y").presentationDetents([.medium, .large], selection: $detent) }
          }
        }
        """)
    #expect(bad.matches(#"\.sheet\s*\("#).count == 1)
    #expect(bad.matches(#"\bpresentationDetents\b"#).count == 1)
    #expect(bad.matches(#"\bPresentationDetent\b"#).count == 1)
    let good = SwiftSource(path: "Nett/Good.swift", text: #"Text("x").nettSheet(isPresented: $shown) { Text("y") }"#)
    #expect(good.matches(#"\.sheet\s*\("#).isEmpty)
  }

  @Test("the sheets the owner named, and a nested one, go through the policy")
  func namedSheets() throws {
    // Add, Import and every other router sheet: one presenter for all of them.
    let routes = try Self.source("Nett/App/RouteDestinations.swift")
    #expect(routes.matches(#"\.nettSheet\(item: \$router\.sheet\)"#).count == 1)
    #expect(routes.matches(#"AddSheet\(\)"#).count == 1)
    #expect(routes.matches(#"AddSheet\(start: \.spend\)"#).count == 1)
    #expect(routes.matches(#"ImportFileSheet\("#).count == 3)
    // Nested: Change category opens from the transaction sheet, itself a router sheet.
    let detail = try Self.source("Nett/Features/Timeline/TransactionDetailSheet.swift")
    #expect(detail.matches(#"\.nettSheet\(isPresented: \$showsCategories"#).count == 1)
    // Questions' own sheets (Something else, Count cash), from Home, Questions and nested flows.
    let questions = try Self.source("Nett/Features/Questions/QuestionActions.swift")
    #expect(questions.matches(#"\.nettSheet\(item: \$flow\.(picker|counting)\)"#).count == 2)
  }

  @Test("Add's last choice is reachable: the choices are one scrolling list with no fixed height")
  func addReachable() throws {
    let add = try Self.source("Nett/Features/Add/AddSheet.swift")
    let lists = add.matches(#"(?<![A-Za-z0-9_.])PaletteList(?=\s*[({])"#)
    #expect(lists.count == 1)
    let list = try #require(lists.first)
    let body = add.text(list.lowerBound..<add.skipCall(from: list.upperBound))
    let rows = body.components(separatedBy: "AddChoiceRow(").dropFirst()
    #expect(rows.count == 5)
    let titles = add.literals.map { add.literal($0) }.filter { ["Spend", "Money in", "Count cash", "Receipt photo", "Import statement"].contains($0) }
    #expect(titles.last == "Import statement")
    #expect(add.matches(#"\.frame\([^)]*height:|\.fixedSize\("#).isEmpty, "a fixed height can cut the last choice off")
  }

  /// Sheets with a fixed primary button at the bottom.
  nonisolated static let footerSheets = [
    "Nett/Features/Add/AddEntryForm.swift", "Nett/Features/Add/ReceiptForm.swift",
    "Nett/Features/Import/ImportFileSheet.swift", "Nett/Features/Plan/PlanSheets.swift",
    "Nett/Features/People/PersonScreen.swift", "Nett/Features/People/PeopleScreen.swift",
    "Nett/Features/Spending/SpendingScreen.swift", "Nett/Features/Timeline/TimelineScreen.swift",
    "Nett/Features/Settings/AISettingsScreen.swift", "Nett/Features/Settings/MemoryScreen.swift",
  ]

  @Test("a fixed footer reserves its space: always a bottom safe-area inset on the scrolling content", arguments: footerSheets)
  func footersReserveSpace(_ path: String) throws {
    let source = try Self.source(path)
    let insets = source.matches(#"\.safeAreaInset\(edge: \.bottom\)"#)
    #expect(!insets.isEmpty, "\(path): no bottom footer found")
    // Each inset is a modifier of a PaletteList, PaletteForm or ScrollView: the content scrolls above the footer
    // (never under it), and the footer rides above the keyboard.
    let containers = source.matches(#"(?<![A-Za-z0-9_.])(PaletteList|PaletteForm|ScrollView)(?=\s*[({])"#).map { match in
      let callEnd = source.skipCall(from: match.upperBound)
      return callEnd..<source.skipModifiers(from: callEnd)
    }
    for inset in insets {
      #expect(
        containers.contains { $0.contains(inset.lowerBound) },
        "\(path):\(source.line(at: inset.lowerBound)): a footer not on scrolling content")
    }
    #expect(source.matches(#"\.overlay\(alignment: \.bottom\)"#).isEmpty, "\(path): an overlay footer covers content")
  }

  @Test("Import's footer is an inset of its form, so the form never runs under it")
  func importFooter() throws {
    let source = try Self.source("Nett/Features/Import/ImportFileSheet.swift")
    let list = try #require(source.matches(#"(?<![A-Za-z0-9_.])PaletteForm(?=\s*[({])"#).first)
    let callEnd = source.skipCall(from: list.upperBound)
    #expect(source.text(callEnd..<source.skipModifiers(from: callEnd)).contains(".safeAreaInset(edge: .bottom)"))
  }

  // MARK: Render: footer and keyboard

  /// The composition every footer sheet uses, at full height on the smallest iPhone: content, then
  /// a primary button in a bottom safe-area inset, then (when typing) the keyboard, which takes the
  /// bottom of the safe area. Stand-in colours make each part measurable.
  struct FooterSheet: View {
    let keyboard: CGFloat
    static let size = CGSize(width: 375, height: 627)  // iPhone SE (667 pt) less the status bar and the sheet's top gap
    static let row: UInt32 = 0x3366CC
    static let footer: UInt32 = 0xEEEEEE
    static let fill: UInt32 = 0x187A42
    static let keys: UInt32 = 0x888888

    var body: some View {
      VStack(spacing: 8) {
        ForEach(0..<4, id: \.self) { _ in Rectangle().fill(Color(rgb: Self.row)).frame(height: 44) }
      }
      .frame(maxHeight: .infinity, alignment: .top)
      .safeAreaInset(edge: .bottom) {
        Button("Import 42 rows") {}
          .buttonStyle(PrimaryButtonStyle(fill: Color(rgb: Self.fill), onFill: Color(rgb: 0xFFFFFF)))
          .padding()
          .background(Color(rgb: Self.footer))
      }
      .safeAreaPadding(.bottom, keyboard)
      .overlay(alignment: .bottom) { Rectangle().fill(Color(rgb: Self.keys)).frame(height: keyboard) }
      .frame(width: Self.size.width, height: Self.size.height)
      .background(Color(rgb: 0xFFFFFF))
    }
  }

  @Test("the footer sits above the keyboard and never over the content, with or without it", arguments: [0, 260, 336] as [CGFloat])
  func keyboard(_ height: CGFloat) throws {
    let view = FooterSheet(keyboard: height)
    let image = try Rendered(view)
    let size = FooterSheet.size
    let footer = image.points(of: FooterSheet.footer, in: CGRect(origin: .zero, size: size), tolerance: 2)
    let rows = image.points(of: FooterSheet.row, in: CGRect(origin: .zero, size: size), tolerance: 2)
    let footerTop = try #require(footer.map(\.y).min())
    let footerBottom = try #require(footer.map(\.y).max())
    let contentBottom = try #require(rows.map(\.y).max())
    #expect(footerBottom <= size.height - height + 0.5, "the footer is under the keyboard")
    #expect(contentBottom < footerTop, "the footer covers content")
    #expect(image.contains(FooterSheet.fill, in: CGRect(x: 0, y: footerTop, width: size.width, height: footerBottom - footerTop)))
    try RenderArchive.save(view, name: "sheet-footer-keyboard-\(Int(height))", scheme: .light)
  }
}
