import Foundation
import Testing

/// Structural rules from the UX audit (9 Dec 2026), kept by scanning the app's view code:
/// - D36: chevrons were drawn four ways; a row that opens something now draws `RowChevron`, the
///   system's own.
/// - D20: spinners were hand-built into button labels, so rows reflowed and buttons vanished while
///   working; work shows through `WorkingLabel` and `.buttonWork`.
/// - D28: "Try again" buttons showed no working state and took repeated taps; they are
///   `RetryButton` (or a `WorkingLabel`).
/// - D10: fields labelled only by a placeholder or a section header; the audited forms put each
///   label beside its field (`LabeledFieldRow`).
/// - The audit's keyboard follow-up: the audited forms chain their text fields (`chainedField`).
@Suite("Design: rows draw one chevron, buttons show work one way, fields keep their labels")
struct RowSourceScanTests {
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared"]
  static let chevronComponent = "Nett/Components/RowChevron.swift"
  static let retryComponent = "Nett/Components/LoadFailed.swift"

  /// Files another builder owns that still draw their own chevron or plain "Try again", from before
  /// these rules: remove a file once it uses the shared view. No other file may.

  static func sources() throws -> [SwiftSource] { try SwiftSource.files(in: folders) }

  static func source(_ path: String) throws -> SwiftSource {
    try #require(try sources().first { $0.path == path }, "\(path) is gone")
  }

  /// The places in `source` that draw a chevron by hand.
  static func chevrons(in source: SwiftSource) -> [Int] {
    source.literals
      .filter { ["chevron.right", "chevron.forward"].contains(source.literal($0)) }
      .map { source.line(at: $0.lowerBound) }
  }

  /// The buttons in `source` with a spinner in their label.
  static func spinners(in source: SwiftSource) -> [Int] {
    source.buttonCalls.filter { $0.call.range(of: #"\bProgressView\b"#, options: .regularExpression) != nil }.map(\.line)
  }

  /// The plain `Button("Try again")` calls in `source`.
  static func plainRetries(in source: SwiftSource) -> [Int] {
    source.buttonCalls.filter { button in
      button.call.hasPrefix("Button(\"") && source.literals.contains { literal in
        literal.lowerBound == button.offset + "Button(\"".utf8.count && source.literal(literal) == "Try again"
      }
    }
    .map(\.line)
  }

  // MARK: The rules over the app

  @Test("only RowChevron draws a row's chevron")
  func oneChevron() throws {
    for source in try Self.sources()
    where source.path != Self.chevronComponent {
      #expect(Self.chevrons(in: source).isEmpty, "\(source.path): lines \(Self.chevrons(in: source)): use RowChevron")
    }
    let component = try Self.source(Self.chevronComponent)
    #expect(Self.chevrons(in: component).count == 1)
    #expect(component.literals.contains { component.literal($0) == "chevron.forward" }, "forward, as the system's")
  }

  @Test("no button builds a spinner into its label")
  func noHandBuiltSpinners() throws {
    for source in try Self.sources() {
      #expect(Self.spinners(in: source).isEmpty, "\(source.path): lines \(Self.spinners(in: source)): use WorkingLabel")
    }
  }

  @Test("Try again shows its work: RetryButton, not a plain button")
  func retries() throws {
    for source in try Self.sources() {
      #expect(Self.plainRetries(in: source).isEmpty, "\(source.path): lines \(Self.plainRetries(in: source)): use RetryButton")
    }
    let component = try Self.source(Self.retryComponent)
    #expect(component.matches(#"WorkingLabel\(Self\.title, systemImage: "#).count == 1)
    #expect(component.matches(#"\.buttonWork\(\.working\(when: working\)\)"#).count == 1)
  }

  // MARK: The audited forms

  @Test(
    "the audited forms put every text field in a LabeledFieldRow",
    arguments: [
      "Nett/Features/Accounts/AddAccountSheet.swift", "Nett/Features/Accounts/AccountDetailScreen.swift",
      "Nett/Features/Add/AddEntryForm.swift", "Nett/Features/Add/ReceiptForm.swift",
      "Nett/Features/Settings/AgentsScreen.swift", "Nett/Features/Settings/NotificationsScreen.swift",
    ])
  func labelledFields(_ path: String) throws {
    let source = try Self.source(path)
    let rows = source.spans(of: #"(?<![A-Za-z0-9_.])LabeledFieldRow(?=\s*[({])"#)
    let fields = source.matches(#"(?<![A-Za-z0-9_.])TextField(?=\s*\()"#)
    let bare = fields.filter { field in !rows.contains { $0.contains(field.lowerBound) } }
    #expect(bare.isEmpty, "\(path): lines \(bare.map { source.line(at: $0.lowerBound) })")
    // ReceiptForm's merchant uses the row's own text field (`LabeledFieldRow(_:text:prompt:)`).
    #expect(!rows.isEmpty, "\(path): no LabeledFieldRow")
  }

  @Test(
    "the audited forms chain their text fields: Next moves on, Done on the last",
    arguments: [
      ("Nett/Features/Accounts/AddAccountSheet.swift", "AddAccountForm_", 3),
      ("Nett/Features/Accounts/AccountDetailScreen.swift", "AccountEditSheet", 2),
      ("Nett/Features/Accounts/AccountDetailScreen.swift", "AddAliasSheet", 1),
      ("Nett/Features/Settings/AgentsScreen.swift", "CreateTokenSection", 1),
    ])
  func chained(_ path: String, _ view: String, _ fields: Int) throws {
    let source = try Self.source(path)
    let form = try #require(source.structs.first { $0.name == view }, "\(view) is gone")
    let text = source.text(form.span)
    #expect(text.components(separatedBy: ".chainedField(").count - 1 == fields, "\(view)")
    #expect(!text.contains(".focused("), "\(view): focus goes through chainedField")
  }

  @Test("Settings draws its destructive rows in one red, and the lock row in its method's glyph (D33)")
  func settingsVisuals() throws {
    let source = try Self.source("Nett/Features/Settings/SettingsScreen.swift")
    for match in source.matches(#"palette\.danger\)"#) {
      let line = source.line(at: match.lowerBound)
      #expect(source.lineText(line).contains("Text("), "line \(line): the danger colour is for error text, not a row")
    }
    #expect(source.matches(#"\.actionTone\(\.destructive\)"#).count == 3, "Start over, Delete account, Sign out")
    #expect(source.matches(#"AppLockOfferText\.symbol\(lock\.method\)"#).count == 1)
    #expect(!source.literals.contains { ["faceid", "touchid"].contains(source.literal($0)) })
  }

  // MARK: The scans themselves

  @Test("the scans catch a hand-drawn chevron, a spinner in a label and a plain Try again")
  func scansCatch() {
    let text = """
      Image(systemName: "chevron.right")
      Button { load() } label: { HStack { Text("Show older"); if loading { ProgressView() } } }
      Button("Try again") { Task { await load() } }
      Button("Try again later") { wait() }
      RetryButton { await load() }
      Button { go() } label: { WorkingLabel("Go") }.buttonWork(.working(when: going))
      """
    let source = SwiftSource(path: "Nett/Sample.swift", text: text)
    #expect(Self.chevrons(in: source) == [1])
    #expect(Self.spinners(in: source) == [2])
    #expect(Self.plainRetries(in: source) == [3])
  }

  @Test("a spinner next to a button, or a chevron named in a comment, is not caught")
  func scansPass() {
    let text = """
      // Image(systemName: "chevron.right") was here.
      Button("Go") { go() }
      ProgressView()
      Text("chevron.right is a symbol")
      """
    let source = SwiftSource(path: "Nett/Sample.swift", text: text)
    #expect(Self.chevrons(in: source).isEmpty)
    #expect(Self.spinners(in: source).isEmpty)
  }
}
