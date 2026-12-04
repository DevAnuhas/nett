import Foundation
import Testing

/// Scans the app's view code (`apps/ios/{Nett,NettWidgets,NettShare,Shared}`) for the patterns
/// behind the first-install defects: prominent system styles and white on the accent (white on
/// mint), and spinners hand-rolled into buttons (buttons that grow while loading).
@Suite("Design: view code uses the shared primary style and working label")
struct ButtonSourceScanTests {
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared"]

  /// Every `.swift` file in the scanned folders, path relative to `apps/ios`.
  static func sources() throws -> [SwiftSource] { try SwiftSource.files(in: folders) }

  @Test("the scan reads the app, the widgets, the share extension and Shared")
  func coverage() throws {
    let paths = Set(try Self.sources().map(\.path))
    #expect(paths.count > 60, "\(paths.count) files")
    for expected in [
      "Nett/App/LockCover.swift", "NettShare/ShareImportView.swift", "NettWidgets/SafeToSpendViews.swift",
      "Shared/Palette.swift", "Shared/PrimaryButton.swift",
    ] {
      #expect(paths.contains(expected), "\(expected) not scanned")
    }
  }

  @Test("no prominent system style, no confirmation-action toolbar button, no white, no hand-rolled spinner")
  func noViolations() throws {
    let sources = try Self.sources()
    let violations = sources.flatMap { ButtonSourceRules.violations(in: $0) }
    #expect(violations.isEmpty, "\n\(violations.map(\.description).joined(separator: "\n"))")
  }

  @Test("the allowed white is still where the allowlist says (update the list if it moved)")
  func allowlistIsCurrent() throws {
    let sources = try Self.sources()
    for allowed in ButtonSourceRules.allowedWhite {
      let source = try #require(sources.first { $0.path == allowed.path }, "\(allowed.path) is gone")
      #expect(source.matches(NSRegularExpression.escapedPattern(for: allowed.snippet)).count == 1, "\(allowed)")
    }
  }

  @Test("the primary style lives in NettKit only: the app wraps it, never redraws it")
  func sharedStyleIsWrapped() throws {
    let sources = try Self.sources()
    let definitions = sources.filter { !$0.matches(#"\bButtonStyle\b\s*\{|:\s*ButtonStyle\b"#).isEmpty }.map(\.path)
    #expect(definitions.isEmpty, "custom button styles outside NettKit: \(definitions)")
  }
}

/// The scanner and the rules on small inputs, so a clean scan means something.
@Suite("Design: the button source rules catch what they claim to")
struct ButtonSourceRulesTests {
  static func violations(_ text: String, path: String = "Nett/Sample.swift") -> [String] {
    ButtonSourceRules.violations(in: SwiftSource(path: path, text: text)).map(\.rule)
  }

  @Test("comments and strings are blanked; code, quotes and line breaks stay")
  func masking() {
    let text = """
      let a = "x // y" // .borderedProminent
      /* .white /* nested */ still */ let b = "\\(f("(")) \\"q\\" " + c
      let m = \"\"\"
        .white "inside"
        \"\"\"
      """
    let code = String(decoding: SwiftSource(path: "t", text: text).code, as: UTF8.self)
    #expect(code.utf8.count == text.utf8.count)
    #expect(code.split(separator: "\n", omittingEmptySubsequences: false).count == 5)
    #expect(!code.contains("borderedProminent"))
    #expect(!code.contains("white"))
    #expect(!code.contains("inside"))
    #expect(code.contains("let a = \""))
    #expect(code.contains("let b = \""))
    #expect(code.contains("+ c"), "the interpolation's parenthesis inside a string didn't swallow the code after it")
  }

  @Test("prominent styles and confirmation actions are caught, in code only")
  func prominent() {
    #expect(Self.violations("Button(\"Go\") {}.buttonStyle(.borderedProminent)") == [ButtonSourceRules.prominent])
    #expect(Self.violations("x.buttonStyle(.glassProminent)") == [ButtonSourceRules.prominent])
    #expect(Self.violations("x.buttonStyle(BorderedProminentButtonStyle())") == [ButtonSourceRules.prominent])
    #expect(Self.violations("// Not `.borderedProminent`: many primaries\nlet s = \".borderedProminent\"").isEmpty)
    #expect(
      Self.violations("ToolbarItem(placement: .confirmationAction) { Button(\"Done\") {} }") == [ButtonSourceRules.prominentToolbar])
    #expect(Self.violations("Button(\"Save\", role: .confirm) {}") == [ButtonSourceRules.prominentToolbar])
    #expect(Self.violations("ToolbarItem(placement: .primaryAction) { Button(\"Edit\") {} }").isEmpty)
  }

  @Test("white is caught except the allowlisted tile")
  func white() {
    #expect(Self.violations("Text(\"Go\").foregroundStyle(.white)") == [ButtonSourceRules.white])
    #expect(Self.violations("Text(\"Go\").foregroundColor(Color.white)") == [ButtonSourceRules.white])
    #expect(Self.violations("Image(\"x\").tint(UIColor.white)") == [ButtonSourceRules.white])
    let tile = "InstitutionTile.Colors(plate: Color.white, monogramFill: fill, monogramText: text, border: line)"
    #expect(Self.violations(tile, path: "Nett/Components/InstitutionLogo.swift").isEmpty)
    #expect(Self.violations(tile, path: "Nett/Other.swift") == [ButtonSourceRules.white], "allowed in one file only")
    #expect(Self.violations("let whiteness = 1; x.whitespace").isEmpty)
  }

  @Test("a spinner in a styled button is caught; the working label and list rows are not")
  func spinner() {
    let handRolled = """
      Button {
        Task { await save() }
      } label: {
        HStack {
          if saving { ProgressView() }
          Text("Save")
        }
        .frame(maxWidth: .infinity)
      }
      .buttonStyle(.nettPrimary)
      .controlSize(.large)
      """
    #expect(Self.violations(handRolled) == [ButtonSourceRules.spinner])
    #expect(Self.violations("Button(action: go) { if busy { ProgressView() } else { Text(\"Go\") } }\n  .buttonStyle(.bordered)")
      == [ButtonSourceRules.spinner])
    #expect(Self.violations("Button(action: go) { ProgressView() }.buttonStyle(PrimaryButtonStyle(fill: a, onFill: b))")
      == [ButtonSourceRules.spinner])
    let shared = """
      Button(action: send) { WorkingLabel(title, systemImage: "envelope") }
        .buttonStyle(.bordered)
        .buttonWork(.working(when: sending))
      """
    #expect(Self.violations(shared).isEmpty)
    let listRow = """
      Button(role: .destructive) { confirm = true } label: {
        HStack { Text("Sign out"); if signingOut { ProgressView() } }
      }
      .actionTone(.destructive)
      .disabled(signingOut)
      """
    #expect(Self.violations(listRow).isEmpty, "a list row's trailing spinner doesn't resize the row")
    let separate = """
      Button("Go") { go() }
        .buttonStyle(.nettPrimary)
      ProgressView()
      """
    #expect(Self.violations(separate).isEmpty, "a spinner next to the button is not in it")
  }

  @Test("a destructive action outside the native containers must take .actionTone (red label, red icon)")
  func destructiveTone() {
    let mismatched = """
      Button(role: .destructive) { confirm = true } label: {
        WorkingLabel("Undo rule", systemImage: "arrow.uturn.backward")
      }
      .buttonWork(.working(when: undoing))
      """
    #expect(Self.violations(mismatched) == [ButtonSourceRules.destructiveTone])
    let inline = #"Button("Remove photo", systemImage: "trash", role: .destructive) { remove() }"#
    #expect(Self.violations(inline) == [ButtonSourceRules.destructiveTone])
    let matched = """
      Button(role: .destructive) { confirm = true } label: {
        WorkingLabel("This never happened", systemImage: "xmark.circle")
      }
      .actionTone(.destructive)
      .buttonWork(.working(when: voiding))
      """
    #expect(Self.violations(matched).isEmpty)
    let standard = """
      Button { showsCategories = true } label: { WorkingLabel("Change category", systemImage: "tag") }
      """
    #expect(Self.violations(standard).isEmpty, "a standard action keeps the accent")
    let native = """
      row
        .swipeActions { Button("Revoke", systemImage: "xmark.circle", role: .destructive) { revoke() } }
        .contextMenu { Button("Revoke", systemImage: "xmark.circle", role: .destructive) { revoke() } }
        .confirmationDialog("Void it?", isPresented: $asking) { Button("Void it", role: .destructive) { void() } }
        .alert("Remove?", isPresented: $alerting) { Button("Remove", role: .destructive) { remove() } }
      Menu { Button("Delete", systemImage: "trash", role: .destructive) { delete() } } label: { Text("More") }
      """
    #expect(Self.violations(native).isEmpty, "the system already colours these as one")
  }

  @Test("an accent swipe action is caught")
  func swipe() {
    let accent = """
      row.swipeActions(edge: .leading) {
        Button("File") { file() }.tint(Color.palette.accent)
      }
      """
    #expect(Self.violations(accent) == [ButtonSourceRules.swipe])
    #expect(Self.violations("row.swipeActions { Button(\"File\") {}.tint(Color.palette.swipeAccent) }").isEmpty)
  }

  @Test("raw strings and regex literals are blanked too, so a quote in them does not misread the code after")
  func rawStrings() {
    let code = String(decoding: SwiftSource(path: "t", text: ##"let r = #"a "q" .white"# + x.white"##).code, as: UTF8.self)
    #expect(code == ##"let r = #"            "# + x.white"##)
    #expect(Self.violations(#"let r = /"/; x.foregroundStyle(.white)"#) == [ButtonSourceRules.white])
    #expect(Self.violations(##"let r = #/".white"/#; let s = "\(a / b)""##).isEmpty)
    #expect(Self.violations("#Preview(\"x\") {}\n#if DEBUG\n#endif").isEmpty)
  }

  @Test("line numbers count from 1")
  func lines() {
    let source = SwiftSource(path: "t", text: "a\nb\n.buttonStyle(.borderedProminent)")
    #expect(ButtonSourceRules.violations(in: source).map(\.line) == [3])
  }
}
