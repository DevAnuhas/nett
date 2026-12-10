import Foundation
import Testing

@testable import NettKit

/// The synthetic preview's opening screen (`--nett-preview-open <name>`, debug builds): a phone
/// cannot be tapped from the Mac, so a screen is opened by name and then captured.
@Suite("Shell: the preview's opening screen")
struct PreviewRouteTests {
  @Test("the name after the flag opens that screen")
  func named() {
    #expect(PreviewRoute.route(arguments: ["Nett", "--nett-tab-preview", "--nett-preview-open", "questions"]) == .questions(focus: nil))
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "settings"]) == .settings)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "more"]) == .more)
  }

  @Test("every name opens a screen that needs nothing else to show")
  func everyName() {
    #expect(Set(PreviewRoute.names.keys) == [
      "home", "timeline", "questions", "more", "accounts", "import", "spending", "people", "plan", "rules", "settings",
      "ai-settings", "memory", "notifications", "devices", "passkeys", "agents", "activity-log", "track-from", "add",
      "cash-wallet", "add-account",
    ])
    #expect(PreviewRoute.names["cash-wallet"] == .account(id: SampleData.Ids.cash), "the sample cash wallet's own screen")
  }

  /// Owner, 10 Dec 2026: the switch that marks an account as spending money needs screenshots of
  /// its own, on and off.
  @Test("an account Edit form opens on its account's screen, with the switch on or saved off")
  func accountEdits() {
    let counted = ["--nett-preview-open", "account-edit-counted"]
    let notCounted = ["--nett-preview-open", "account-edit-not-counted"]
    #expect(PreviewRoute.route(arguments: counted) == .account(id: SampleData.Ids.comBank))
    #expect(PreviewRoute.route(arguments: notCounted) == .account(id: SampleData.Ids.comBank))
    #expect(PreviewRoute.accountEdit(arguments: counted)?.isSpendable == nil, "as the sample has it: counted")
    #expect(PreviewRoute.accountEdit(arguments: notCounted)?.isSpendable == false)
    #expect(SampleData.home.accounts.first { $0.id == SampleData.Ids.comBank }?.isSpendable == true, "on in the sample")
  }

  /// Owner, 10 Dec 2026: Plan's capture at the largest text stopped above the payday card, so the
  /// sentence whose amount used to split was never in the evidence.
  @Test("Plan's payday card opens on Plan, scrolled to the card, and waits for it to settle")
  func planPayday() {
    let arguments = ["--nett-preview-open", "plan-payday"]
    #expect(PreviewRoute.route(arguments: arguments) == .plan)
    #expect(PreviewRoute.reveal(arguments: arguments)?.anchor == PreviewRoute.planPaydayAnchor)
    #expect(PreviewRoute.settleTime(arguments: arguments) == .seconds(3))
    #expect(PreviewRoute.reveal(arguments: ["--nett-preview-open", "plan"]) == nil, "plain Plan opens at its top")
    // Taller than the small phone's screen at the largest text: captured from each end.
    let end = PreviewRoute.reveal(arguments: ["--nett-preview-open", "plan-payday-end"])
    #expect(end?.anchor == PreviewRoute.planPaydayAnchor && end?.showsEnd == true && end?.route == .plan)
    #expect(PreviewRoute.reveal(arguments: arguments)?.showsEnd == false)
  }

  @Test("an Edit form waits longer to settle; a screen and no flag wait a second")
  func settleTime() {
    #expect(PreviewRoute.settleTime(arguments: ["--nett-preview-open", "account-edit-counted"]) == .seconds(3))
    #expect(PreviewRoute.settleTime(arguments: ["--nett-preview-open", "home"]) == .seconds(1))
    #expect(PreviewRoute.settleTime(arguments: []) == .seconds(1))
    #expect(PreviewRoute.accountEdit(arguments: ["--nett-preview-open", "home"]) == nil)
  }

  @Test("no flag, no name after it, or an unknown name opens nothing")
  func nothing() {
    #expect(PreviewRoute.route(arguments: ["Nett", "--nett-tab-preview"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "delete-account"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "--nett-tab-preview"]) == nil)
    #expect(PreviewRoute.route(arguments: []) == nil)
  }

  /// scripts/ci/ios-screens.sh waits for `<data container>/tmp/nett-preview-ready` before each
  /// capture: a renamed or moved marker would fail every screen of the tour.
  @Test("the ready marker keeps its name and sits in the app's temporary directory")
  func readyMarker() throws {
    #expect(PreviewRoute.readyMarkerName == "nett-preview-ready")
    let url = PreviewRoute.readyMarkerURL
    #expect(url.lastPathComponent == PreviewRoute.readyMarkerName)
    #expect(url.deletingLastPathComponent().standardizedFileURL.path
      == FileManager.default.temporaryDirectory.standardizedFileURL.path)
    let script = try String(contentsOf: KitRepo.url("scripts/ci/ios-screens.sh"), encoding: .utf8)
    #expect(script.contains("/tmp/\(PreviewRoute.readyMarkerName)"), "the script waits for the same file")
  }

  /// The job captures every screen the preview can open (apps/ios/NettUITests/screens.txt, read by
  /// scripts/ci/ios-screens.sh): a name added here and not there would never be looked at.
  @Test("the screen tour covers exactly the preview's screens")
  func tourCoversEveryScreen() throws {
    let list = try String(contentsOf: KitRepo.url("apps/ios/NettUITests/screens.txt"), encoding: .utf8)
    let names = list.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty && !$0.hasPrefix("#") }
    #expect(names.count == Set(names).count, "no screen twice")
    #expect(Set(names) == PreviewRoute.allNames)
  }
}

/// The tour's account Edit forms open their sheet through one debug-only seam: an environment flag
/// that is false by default and set only by the debug preview, so the app itself never opens a
/// sheet on its own.
@Suite("Shell: the preview's account Edit forms")
struct PreviewAccountEditSeamTests {
  @Test("the flag is false by default and set only in the debug preview")
  func debugOnly() throws {
    let environment = try UXAuditSource.file("Nett/App/PreviewEnvironment.swift")
    #expect(environment.matches(#"@Entry var opensAccountEditForPreview = false"#).count == 1)
    let app = try UXAuditSource.file("Nett/App/NettApp.swift")
    let sets = app.matches(#"\.environment\(\\\.opensAccountEditForPreview"#)
    #expect(sets.count == 1)
    let debug = try #require(app.matches(#"#if DEBUG"#).first)
    let end = try #require(app.matches(#"#endif"#).first)
    #expect(sets.allSatisfy { $0.lowerBound > debug.upperBound && $0.upperBound < end.lowerBound }, "inside the first #if DEBUG")
  }

  @Test("the revealed part's anchor is nil by default, set only in the debug preview, and only Plan's payday card answers it")
  func revealDebugOnly() throws {
    let environment = try UXAuditSource.file("Nett/App/PreviewEnvironment.swift")
    #expect(environment.matches(#"@Entry var previewReveal: PreviewRoute\.Reveal\? = nil"#).count == 1)
    let app = try UXAuditSource.file("Nett/App/NettApp.swift")
    let sets = app.matches(#"\.environment\(\\\.previewReveal\b"#)
    let debug = try #require(app.matches(#"#if DEBUG"#).first)
    let end = try #require(app.matches(#"#endif"#).first)
    #expect(sets.count == 1 && sets.allSatisfy { $0.lowerBound > debug.upperBound && $0.upperBound < end.lowerBound })
    let plan = try UXAuditSource.file("Nett/Features/Plan/PlanningScreen.swift")
    #expect(plan.matches(#"guard let reveal, reveal\.anchor == PreviewRoute\.planPaydayAnchor, model\.screen != nil"#).count == 1)
    #expect(plan.matches(#"\.id\(PreviewRoute\.planPaydayAnchor\)"#).count == 1)
  }

  @Test("the account screen opens Edit only with the flag, and the sheet scrolls only when told")
  func accountScreen() throws {
    let source = try UXAuditSource.file("Nett/Features/Accounts/AccountDetailScreen.swift")
    #expect(source.matches(#"if opensEditForPreview, loaded != nil, model\.canEdit, sheet == nil \{ sheet = \.edit \}"#).count == 1)
    #expect(source.matches(#"revealsSpendable: opensEditForPreview"#).count == 1)
    #expect(source.matches(#"guard revealsSpendable, form\.canBeSpendable else \{ return \}"#).count == 1)
    #expect(source.matches(#"\.id\(Self\.spendableRow\)"#).count == 1)
  }
}
