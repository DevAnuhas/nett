import Foundation
import Testing

@testable import NettKit

/// The owner's D6: no version numbers in the Shortcut or in anything the app says about it ("v3",
/// "v4", "version 4"). The web keeps its own Shortcut for people without the app.
@Suite("Text capture: the app never names a Shortcut version")
struct ShortcutWordingTests {
  static func namesVersion(_ text: String) -> Bool {
    text.contains(#/(?i)\bv\d+\b|\bversion\b/#)
  }

  /// A string that talks about the Shortcut and names a version.
  static func breaksRule(_ text: String) -> Bool {
    text.localizedCaseInsensitiveContains("shortcut") && namesVersion(text)
  }

  /// The folders the app is built from, relative to `apps/ios`.
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared", "NettKit/Sources"]

  /// Every single-line string literal outside `//` comment lines, with its place. (Multi-line
  /// literals are not read; the app has none that mention the Shortcut.)
  static func literals() throws -> [(place: String, text: String)] {
    let ios = KitRepo.url("apps/ios")
    var found: [(String, String)] = []
    for folder in folders {
      let files = try #require(FileManager.default.enumerator(at: ios.appendingPathComponent(folder), includingPropertiesForKeys: nil))
      for case let url as URL in files where url.pathExtension == "swift" {
        let lines = try String(contentsOf: url, encoding: .utf8).split(separator: "\n", omittingEmptySubsequences: false)
        for (index, line) in lines.enumerated() where !line.trimmingCharacters(in: .whitespaces).hasPrefix("//") {
          for match in line.matches(of: #/"(?:[^"\\]|\\.)*"/#) {
            found.append(("\(folder)/…/\(url.lastPathComponent):\(index + 1)", String(match.output)))
          }
        }
      }
    }
    return found
  }

  @Test("the rule catches what it should, and only that")
  func rule() {
    #expect(Self.breaksRule("Already using the nett Shortcut from the web (v3 or v4)?"))
    #expect(Self.breaksRule("the shortcut, version 4"))
    #expect(Self.breaksRule("the V4 Shortcut"))
    #expect(!Self.breaksRule(AutomationGuide.duplicateWarning))
    #expect(!Self.breaksRule("GET /v1/devices"), "an API path is not about the Shortcut")
    #expect(!Self.breaksRule("This app version can't change that part of the plan."), "nor is the app's version")
    #expect(!Self.breaksRule("Shortcuts → Automation"))
  }

  @Test("the guide's steps, the warning and the notes")
  func guide() {
    let texts =
      AutomationGuide.iOS27.map(\.text) + AutomationGuide.iOS26.map(\.text)
      + [AutomationGuide.addShortcut, AutomationGuide.duplicateWarning, AutomationGuide.filterNote]
    for text in texts {
      #expect(!Self.namesVersion(text), "\(text)")
    }
  }

  @Test("no string about the Shortcut in the app, the widgets, the share extension or NettKit names a version")
  func everyString() throws {
    let literals = try Self.literals()
    let aboutShortcut = literals.filter { $0.text.localizedCaseInsensitiveContains("shortcut") }
    #expect(
      aboutShortcut.contains { $0.text.contains("Shortcut from the web") }, "the scan reads AutomationGuide.swift")
    let offending = literals.filter { Self.breaksRule($0.text) }
    #expect(offending.isEmpty, "\(offending.map { "\($0.place) \($0.text)" }.joined(separator: "\n"))")
  }
}
