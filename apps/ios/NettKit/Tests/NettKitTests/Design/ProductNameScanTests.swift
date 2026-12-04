import Foundation
import Testing

/// Scans everything the app says for lower-case `nett` used as the product name (owner, 4 Dec
/// 2026: "Nett" everywhere): the string literals of the app, the widgets, the share extension,
/// `Shared/` and NettKit, every string in the Info.plists, and the xcconfig's display strings.
@Suite("Design: the product is written Nett")
struct ProductNameScanTests {
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared", "NettKit/Sources"]
  static let plists = ["Nett-Info.plist", "NettShare-Info.plist", "NettWidgets-Info.plist"]
  static let xcconfigs = [
    "Base.xcconfig", "Debug.xcconfig", "Release.xcconfig", "Identity.xcconfig", "Nett.xcconfig",
    "NettShare.xcconfig", "NettWidgets.xcconfig",
  ]

  @Test("the scan reads the app, the widgets, the share extension, Shared and NettKit, raw strings included")
  func coverage() throws {
    let sources = try SwiftSource.files(in: Self.folders)
    let paths = Set(sources.map(\.path))
    #expect(paths.count > 180, "\(paths.count) files")
    for expected in [
      "Nett/App/LockCover.swift", "Nett/Intents/NettAppShortcuts.swift", "NettShare/ShareImportView.swift",
      "NettWidgets/SafeToSpendViews.swift", "Shared/CountCashIntent.swift",
      "NettKit/Sources/NettKit/Features/Capture/AutomationGuide.swift",
      "NettKit/Sources/NettKit/SMS/SMSPatterns.swift",
    ] {
      #expect(paths.contains(expected), "\(expected) not scanned")
    }
    let literals = sources.flatMap { source in source.literals.map(source.literal) }
    #expect(literals.contains { $0.contains("Save to Nett") }, "the App Intent's title is read")
    #expect(literals.contains("NETT-TEST"), "raw strings are read")
  }

  @Test("no string literal says lower-case nett")
  func swiftLiterals() throws {
    let slips = try SwiftSource.files(in: Self.folders).flatMap { ProductNameRules.slips(in: $0) }
    #expect(slips.isEmpty, "\n\(slips.map(\.description).joined(separator: "\n"))")
  }

  @Test("the allowed lines are still where the allow-list says (update the list if one moved)")
  func allowlistIsCurrent() throws {
    let sources = try SwiftSource.files(in: Self.folders)
    for allowed in ProductNameRules.allowedPlaces {
      let source = try #require(sources.first { $0.path == allowed.path }, "\(allowed.path) is gone")
      #expect(String(decoding: source.original, as: UTF8.self).contains(allowed.snippet), "\(allowed)")
    }
  }

  @Test("no Info.plist string says lower-case nett", arguments: ProductNameScanTests.plists)
  func infoPlist(file: String) throws {
    var slips: [ProductNameRules.Slip] = []
    func visit(_ value: Any, at path: String) {
      switch value {
      case let text as String where !ProductNameRules.slips(in: text).isEmpty:
        slips.append(.init(place: "\(file) \(path)", text: text))
      case let dictionary as [String: Any]:
        for (key, child) in dictionary { visit(child, at: "\(path)/\(key)") }
      case let array as [Any]:
        for (index, child) in array.enumerated() { visit(child, at: "\(path)[\(index)]") }
      default: break
      }
    }
    visit(try AppBundleFiles.infoPlist(file), at: "")
    #expect(slips.isEmpty, "\(slips)")
  }

  @Test("no xcconfig display string says lower-case nett", arguments: ProductNameScanTests.xcconfigs)
  func xcconfigDisplayStrings(file: String) throws {
    let shown = try AppBundleFiles.xcconfig(file).filter { $0.key == "NETT_DISPLAY_NAME" || $0.key.hasPrefix("INFOPLIST_KEY_") }
    let slips = shown.filter { !ProductNameRules.slips(in: $0.value).isEmpty }
    #expect(slips.isEmpty, "\(slips)")
  }

  @Test("Face ID asks \"Unlock Nett with Face ID.\" (owner, 4 Dec 2026)")
  func faceIDPrompt() throws {
    let name = try #require(try AppBundleFiles.xcconfig("Identity.xcconfig")["NETT_DISPLAY_NAME"])
    let prompt = try #require(try AppBundleFiles.xcconfig("Nett.xcconfig")["INFOPLIST_KEY_NSFaceIDUsageDescription"])
    #expect(prompt.replacingOccurrences(of: "$(NETT_DISPLAY_NAME)", with: name) == "Unlock Nett with Face ID.")
  }
}

/// The rule and the literal scan on small inputs, so a clean scan means something.
@Suite("Design: the product-name rule catches slips and lets identifiers through")
struct ProductNameRulesTests {
  static func slipCount(_ text: String) -> Int { ProductNameRules.slips(in: text).count }

  static func places(_ swift: String) -> [String] {
    ProductNameRules.slips(in: SwiftSource(path: "Nett/Sample.swift", text: swift)).map(\.place)
  }

  @Test("every pattern compiles (a broken one would quietly allow everything or nothing)")
  func patterns() {
    for pattern in [ProductNameRules.word] + ProductNameRules.identifiers.map(\.pattern) {
      #expect((try? NSRegularExpression(pattern: pattern)) != nil, "\(pattern)")
    }
  }

  @Test(
    "lower-case nett as the product's name is a slip",
    arguments: [
      "Save to nett", "Unlock nett with Face ID.", "nett can only send a few sign-in emails an hour",
      "Something went wrong in nett.", "never nett's own parts", "nett: open to update", "(nett)",
      "“nett”", "Open in nett\nnext line",
    ])
  func slip(text: String) {
    #expect(Self.slipCount(text) == 1, "\(text)")
  }

  @Test(
    "identifiers are allowed: URL schemes, packages, bundle and group ids, domains, paths, variables",
    arguments: [
      "nett://open/questions", "nett-dev://auth/callback?code=abc", "nett:auth/callback?code=abc",
      "redirect_to=nett%3A%2F%2Fauth%2Fcallback", "@nett/core", "com.arnoandco.nett",
      "group.com.arnoandco.nett", "com.arnoandco.nett.widgets", "$(AppIdentifierPrefix)com.arnoandco.nett.shared",
      "https://nett-ledger.vercel.app/settings", "brand/nett-mark.svg", "nett-today-1234", "/tmp/nett",
      "nett_dev_0123", "nett_session", "NETT_DISPLAY_NAME", "$(NETT_URL_SCHEME)", "NETT-TEST",
    ])
  func identifier(text: String) {
    #expect(Self.slipCount(text) == 0, "\(text)")
  }

  @Test("the product's name and other words are fine", arguments: ["Save to Nett", "Nett", "nettle", "Bennett", "garnett"])
  func fine(text: String) {
    #expect(Self.slipCount(text) == 0, "\(text)")
  }

  @Test("an identifier next to a slip does not hide it")
  func mixed() {
    #expect(Self.slipCount("Open nett://open/questions in nett") == 1)
    #expect(Self.slipCount("nett.app is nett's site") == 1)
  }

  @Test("in Swift: literals are read, comments and code are not")
  func swift() {
    #expect(Self.places("Text(\"Welcome to nett\")") == ["Nett/Sample.swift:1"])
    #expect(Self.places("// nett in a comment\nlet nett = 1 /* nett */").isEmpty)
    #expect(Self.places("let url = URL(string: \"nett://open\")\nlet id = \"com.arnoandco.nett\"").isEmpty)
  }

  @Test("in Swift: a bare identifier is allowed on its listed line only")
  func allowedPlace() {
    let preview = "let model = ShareImportModel(appGroupURL: nil, urlScheme: \"nett\")"
    #expect(ProductNameRules.slips(in: SwiftSource(path: "NettShare/ShareImportView.swift", text: preview)).isEmpty)
    #expect(Self.places(preview) == ["Nett/Sample.swift:1"], "the same line elsewhere is a slip")
    let mixed = "let model = ShareImportModel(urlScheme: \"nett\")\nText(\"Open nett\")"
    #expect(
      ProductNameRules.slips(in: SwiftSource(path: "NettShare/ShareImportView.swift", text: mixed)).map(\.place)
        == ["NettShare/ShareImportView.swift:2"], "only the listed line is allowed")
  }

  @Test("in Swift: interpolations are code; the text around them is read")
  func interpolation() {
    #expect(Self.places(#"let s = "\(count) payments in nett""#) == ["Nett/Sample.swift:1"])
    #expect(Self.places(#"let s = "\(nett.count) payments""#).isEmpty)
    #expect(Self.places(#"let s = "\(f("nett")) payments""#) == ["Nett/Sample.swift:1"], "a literal inside one is read")
  }

  @Test("in Swift: multi-line and raw strings, with the line of the slip")
  func multiline() {
    let text = "let a = 1\nlet s = \"\"\"\n  Open it\n  in nett\n  \"\"\"\nlet r = #\"Save to \"nett\"\"#"
    #expect(Self.places(text) == ["Nett/Sample.swift:4", "Nett/Sample.swift:6"])
    #expect(Self.places(#"let r = /nett/"#).isEmpty, "a regex is not text")
  }
}
