import Foundation
import Testing

/// Structural fixes from the UX audit of 9 Dec 2026 (D-numbers are the audit's), kept from coming
/// back by scanning the view code. The words and the logic behind them are tested in the features'
/// own suites; these check that the screens use them.
enum UXAuditSource {
  static func file(_ path: String) throws -> SwiftSource {
    let folder = String(path.split(separator: "/").dropLast().joined(separator: "/"))
    return try #require(try SwiftSource.files(in: [folder]).first { $0.path == path }, "\(path) is gone")
  }

  /// The code of a `struct` in `source`.
  static func view(_ name: String, in source: SwiftSource) throws -> String {
    let declaration = try #require(source.structs.first { $0.name == name }, "\(name) is gone from \(source.path)")
    return source.text(declaration.span)
  }

  /// The code of a function `name` in `source`, signature and body.
  static func function(_ name: String, in source: SwiftSource) throws -> String {
    let match = try #require(source.matches(#"func \#(name)\("#).first, "func \(name) is gone from \(source.path)")
    let brace = try #require(source.code[match.upperBound...].firstIndex(of: UInt8(ascii: "{")))
    return source.text(match.lowerBound..<source.skipCall(from: brace))
  }

  /// Each `name(…)` call with what is chained after it, as code.
  static func chains(of name: String, in source: SwiftSource) -> [String] {
    source.matches(#"(?<![A-Za-z0-9_.])\#(name)(?=\s*[({])"#).map { match in
      let callEnd = source.skipCall(from: match.upperBound)
      return source.text(match.lowerBound..<source.skipModifiers(from: callEnd))
    }
  }
}

@Suite("UX audit, 9 Dec 2026: an empty state is a section of its list, never drawn over it")
struct EmptyStateScanTests {
  @Test(
    "People and Rules draw their empty state in the list; the overlay is only for the first read",
    arguments: ["Nett/Features/People/PeopleScreen.swift", "Nett/Features/Rules/RulesScreen.swift"])
  func inTheList(_ path: String) throws {
    let source = try UXAuditSource.file(path)
    #expect(!source.matches(#"ContentUnavailableView\b"#).isEmpty, "\(path): the empty state is gone")
    for overlay in source.spans(of: #"\.overlay\b"#) {
      #expect(
        !source.text(overlay).contains("ContentUnavailableView"),
        "\(path):\(source.line(at: overlay.lowerBound)): an empty state over the list")
    }
  }

  @Test("People's empty state offers Add a person, not only the toolbar glyph")
  func peopleAction() throws {
    let source = try UXAuditSource.file("Nett/Features/People/PeopleScreen.swift")
    let empty = try #require(source.spans(of: #"ContentUnavailableView(?=\s*\{)"#).first)
    #expect(source.text(empty).contains("adding = true"))
  }

  @Test("Change category says when the search matches nothing, instead of a blank list")
  func changeCategoryNoResults() throws {
    let source = try UXAuditSource.file("Nett/Features/Timeline/TransactionDetailSheet.swift")
    #expect(try UXAuditSource.view("ChangeCategorySheet", in: source).contains("ContentUnavailableView.search"))
  }
}

@Suite("UX audit, 9 Dec 2026: Settle up is a labelled form titled by the button that opened it")
struct SettleSheetScanTests {
  @Test("the sheet is a form, its place picker and note show their labels, and its title is the form's")
  func form() throws {
    let source = try UXAuditSource.file("Nett/Features/People/PersonScreen.swift")
    let sheet = try UXAuditSource.view("SettleSheet", in: source)
    #expect(sheet.contains("PaletteForm"), "a menu picker outside a form shows no label")
    #expect(!sheet.contains("ScrollView"))
    #expect(!sheet.contains(".pickerStyle(.segmented)"), "segments of full names are cut alike")
    #expect(!sheet.contains(".pickerStyle(.menu)"))
    #expect(sheet.contains("LabeledFieldRow("), "Note has a visible label")
    #expect(sheet.contains(".navigationTitle(form.title)"))
    let screen = try UXAuditSource.view("Person", in: source)
    #expect(screen.contains("SettleForm.title(name:"), "the button and the title share their words")
  }
}

@Suite("UX audit, 9 Dec 2026: Questions")
struct QuestionsScanTests {
  static let folder = "Nett/Features/Questions"

  @Test("Something else offers Remember above the rows that file on one tap")
  func rememberFirst() throws {
    let source = try UXAuditSource.file("\(Self.folder)/SomethingElseSheet.swift")
    #expect(source.matches(#"ruleSection\s+placesSection"#).count == 1)
    #expect(source.matches(#"placesSection\s+ruleSection"#).isEmpty)
  }

  @Test("every void in Questions goes through the one confirmation, whichever way it was reached")
  func oneVoidConfirmation() throws {
    let sources = try SwiftSource.files(in: [Self.folder])
    let dialogs = sources.flatMap { source in source.matches(#"\.confirmationDialog\b"#).map { _ in source.path } }
    #expect(dialogs == ["\(Self.folder)/QuestionActions.swift"], "one dialog: voidConfirmation's")
    let actions = try #require(sources.first { $0.path == "\(Self.folder)/QuestionActions.swift" })
    #expect(actions.matches(#"\.voidConfirmation\(\$flow\.voiding"#).count == 1, "the card's void")
    let sheet = try #require(sources.first { $0.path == "\(Self.folder)/SomethingElseSheet.swift" })
    let voids = sheet.matches(#"onFile\(\.void\("#)
    let confirmed = sheet.spans(of: #"\.voidConfirmation(?=\()"#)
    #expect(voids.count == 1)
    #expect(voids.allSatisfy { void in confirmed.contains { $0.contains(void.lowerBound) } }, "Void it voided at once")
  }

  @Test("Something else's empty lists say why, and Didn't happen has no search field")
  func pickerLists() throws {
    let sheet = try UXAuditSource.file("\(Self.folder)/SomethingElseSheet.swift")
    #expect(sheet.matches(#"emptyText\(searching: query\)"#).count == 1)
    #expect(sheet.matches(#"\.pickerSearch\("#).count == 1)
    let helper = try UXAuditSource.function("pickerSearch", in: sheet)
    #expect(helper.contains("if tab.isSearchable {"))
    #expect(sheet.matches(#"\bsearchable\("#).count == 1, "only in pickerSearch, behind isSearchable")
    #expect(helper.contains("searchable("))
  }

  @Test("a link that couldn't be read is a warning with Try again, not a checkmark")
  func unreadableLink() throws {
    let screen = try UXAuditSource.file("\(Self.folder)/QuestionsScreen.swift")
    let start = try #require(screen.matches(#"case \.unreadable\("#).first).lowerBound
    let end = try #require(screen.matches(#"\bdefault:"#).first { $0.lowerBound > start }).lowerBound
    #expect(screen.text(start..<end).contains("RetryButton"))
    #expect(screen.matches(#"case \.missed"#).count == 1)
  }

  @Test("the intro and Teach Nett share one section: no double gap")
  func oneHeaderSection() throws {
    let screen = try UXAuditSource.file("\(Self.folder)/QuestionsScreen.swift")
    let header = try UXAuditSource.view("QuestionsList", in: screen)
    #expect(header.contains("if model.showsGroupSection { progressHeader }"))
    #expect(screen.matches(#"private var progressHeader: some View \{\s*VStack"#).count == 1, "not a Section of its own")
  }

  @Test("a merchant's logo keeps its slot while it loads and grows with the text")
  func logoSlot() throws {
    let source = try UXAuditSource.file("\(Self.folder)/MerchantLogoHeader.swift")
    #expect(source.matches(#"@ScaledMetric"#).count >= 1)
    #expect(source.matches(#"Color\.clear"#).count == 1, "the reserved slot")
    #expect(source.matches(#"frame\(width: 28"#).isEmpty, "a fixed 28 pt logo")
  }
}

@Suite("UX audit, 9 Dec 2026: Plan's buttons")
struct PlanButtonsScanTests {
  @Test("moving money into savings is never styled destructive; the decision is one row")
  func savingsDecision() throws {
    let source = try UXAuditSource.file("Nett/Features/Plan/PlanningScreen.swift")
    let dialogs = source.spans(of: #"\.confirmationDialog\b"#).map { source.text($0) }
    #expect(dialogs.count == 1)
    #expect(dialogs.allSatisfy { !$0.contains("role: .destructive") }, "a role for every decision")
    #expect(dialogs.allSatisfy { $0.contains("SavingsProposal.isDestructive(decision)") })
    let decision = try UXAuditSource.function("decisionSection", in: source)
    #expect(decision.contains("VStack(alignment: .leading, spacing: 12)"), "one row, no hairlines")
  }

  @Test("recurring suggestions use the app's secondary style and say what they record")
  func recurring() throws {
    let source = try UXAuditSource.file("Nett/Features/Plan/RecurringSections.swift")
    #expect(source.matches(#"\.buttonStyle\(\.bordered\)"#).isEmpty)
    #expect(source.matches(#"\.buttonStyle\(\.nettSecondary\)"#).count == 1)
    #expect(source.matches(#"RecurringChargesModel\.label\(decision\)"#).count == 1)
  }

  @Test("no screen in these folders uses the system's bordered style for a secondary action")
  func noBordered() throws {
    for source in try SwiftSource.files(in: [
      "Nett/Features/Questions", "Nett/Features/People", "Nett/Features/Rules", "Nett/Features/Spending",
      "Nett/Features/Plan", "Nett/Features/Timeline",
    ]) {
      let bordered = source.matches(#"\.buttonStyle\(\.bordered\)"#)
      #expect(bordered.isEmpty, "\(source.path): lines \(bordered.map { source.line(at: $0.lowerBound) }): use .nettSecondary")
    }
  }
}

@Suite("UX audit, 9 Dec 2026: failures and loading say so")
struct LoadingStatesScanTests {
  @Test("Change category offers Try again after a failed check")
  func refileRetry() throws {
    let source = try UXAuditSource.file("Nett/Features/Timeline/TransactionDetailSheet.swift")
    let sheet = try UXAuditSource.view("ChangeCategorySheet", in: source)
    #expect(sheet.contains("model.failedRefileCheck"))
    #expect(sheet.contains("RetryButton { await model.checkRefile(failed) }"))
  }

  @Test("Spending says when it is loading another period, and when a refresh failed, with Try again")
  func spending() throws {
    let source = try UXAuditSource.file("Nett/Features/Spending/SpendingScreen.swift")
    #expect(source.matches(#"model\.isSwitching"#).count == 1)
    #expect(source.matches(#"model\.refreshProblem"#).count == 1)
    #expect(source.matches(#"RetryButton \{ await model\.load\(\) \}"#).count == 1)
  }

  /// Review of #117, 10 Dec 2026: the app said "Group by project" where the web says "By project"
  /// (apps/web/src/components/spending/project-totals.tsx). The web's words win.
  @Test("Spending's way to the project view says what the web says: By project")
  func spendingByProject() throws {
    let source = try UXAuditSource.file("Nett/Features/Spending/SpendingScreen.swift")
    let words = source.literals.map(source.literal)
    #expect(words.contains("By project"))
    #expect(!words.contains("Group by project"))
    let web = try String(contentsOf: KitRepo.url("apps/web/src/components/spending/project-totals.tsx"), encoding: .utf8)
    #expect(web.contains("By project"), "the web still says it this way")
  }

  /// Review of #117, 10 Dec 2026: a search with no chips inserted a spinner row at the top, and every
  /// row jumped down and back. The chips row is there only for chips; a reload without them is drawn
  /// over the top of the list, so the rows stay put.
  @Test("Timeline shows a reload in the chips row or over the list, never as a row; says how to retry; names an empty place")
  func timeline() throws {
    let source = try UXAuditSource.file("Nett/Features/Timeline/TimelineScreen.swift")
    let list = try UXAuditSource.view("TimelineList", in: source)
    #expect(list.contains("if !model.chips.isEmpty {"), "the top section is the chips row, only when there are chips")
    #expect(!list.contains("|| model.isReloading"), "a reload never adds a row")
    #expect(list.contains("if model.isReloading { reloadMark }"), "in the chips row when there is one")
    let topOverlays = UXAuditSource.chains(of: "PaletteList", in: source).flatMap { chain in
      let modifiers = SwiftSource(path: "TimelineList's list", text: chain)
      return modifiers.spans(of: #"\.overlay(?=\(alignment: \.top\))"#).map { modifiers.text($0) }
    }
    #expect(topOverlays.count == 1)
    #expect(topOverlays.allSatisfy { $0.contains("model.isReloading && model.chips.isEmpty") && $0.contains("reloadMark") })
    #expect(source.matches(#"ProgressView\(\)\.accessibilityLabel\("#).count == 1, "one mark, labelled for VoiceOver")
    #expect(source.matches(#"RefreshText\.failed"#).count == 1)
    #expect(source.matches(#"model\.emptyPlace"#).count == 1)
  }

  @Test("Count my cash keeps its primary above the keypad and shows what Nett expects")
  func questionCount() throws {
    let source = try UXAuditSource.file("Nett/Features/Questions/QuestionCashCountSheet.swift")
    let chains = UXAuditSource.chains(of: "ScrollView", in: source)
    #expect(chains.count == 1)
    #expect(chains.allSatisfy { $0.contains(".safeAreaInset(edge: .bottom)") && $0.contains("PrimaryButton(") })
    #expect(source.matches(#"MoneyText\(money: expected\)"#).count == 1)
  }
}

@Suite("Return walks a form's text fields: Next while one follows, Done on the last")
struct ReturnKeyScanTests {
  @Test(
    "every text field of these forms joins the chain (chainedField), in the order the keyboard bar walks",
    arguments: [
      ("Nett/Features/Plan/PlanSheets.swift", "PlanForm"),
      ("Nett/Features/People/PeopleScreen.swift", "AddPersonSheet"),
    ])
  func chained(_ path: String, _ form: String) throws {
    let source = try UXAuditSource.file(path)
    let fields = UXAuditSource.chains(of: "TextField", in: source)
    #expect(!fields.isEmpty)
    for field in fields {
      #expect(field.contains(".chainedField("), "\(path): \(field.prefix(60))…")
    }
    #expect(source.matches(#"\.focused\("#).isEmpty, "\(path): focus goes through chainedField")
    #expect(source.matches(#"\.onSubmit\b"#).isEmpty, "\(path): a second Return handler would move focus twice")
    _ = try UXAuditSource.view(form, in: source)
  }

  @Test("the goal's unit goes on to How many, in the order the form's bar uses")
  func goal() throws {
    let source = try UXAuditSource.file("Nett/Features/Plan/PlanSheets.swift")
    let sheet = try UXAuditSource.view("GoalSheet", in: source)
    #expect(sheet.contains("[.name, .unit, .quantity, .deposit]"))
    #expect(sheet.contains(".chainedField(focus, .unit, order: fields)"))
    #expect(sheet.contains(".chainedField(focus, .quantity, order: fields)"))
    #expect(sheet.contains("fields: fields"), "the bar and Return share one order")
  }
}

/// Review of #117, 10 Dec 2026: at the largest text on a small phone, Add account's bank row set
/// "Bank" beside "Choose a bank" and both broke mid-word. At accessibility sizes the label goes above
/// the value, as the Timeline's state mark goes above its title (`TimelineRowSourceTests`).
@Suite("Add account: the bank row at accessibility sizes")
struct AddAccountBankRowScanTests {
  @Test("the label goes above the value at accessibility sizes, beside it otherwise, and keeps its identifier")
  func stacked() throws {
    let source = try UXAuditSource.file("Nett/Features/Accounts/AddAccountSheet.swift")
    let form = try UXAuditSource.view("AddAccountForm_", in: source)
    #expect(form.contains(#"@Environment(\.dynamicTypeSize) private var typeSize"#))
    #expect(source.matches(#"typeSize\.isAccessibilitySize\s*\?\s*AnyLayout\(VStackLayout\(alignment: \.leading"#).count == 1)
    #expect(source.matches(#"\} label: \{\s*institutionLayout \{"#).count == 1, "the row's label is laid out by it")
    #expect(
      source.matches(#"if !typeSize\.isAccessibilitySize \{ Spacer\(\) \}"#).count == 1,
      "no Spacer stretching the stacked row")
    let identifiers = source.spans(of: #"\.accessibilityIdentifier(?=\()"#).map { span in
      source.literals.filter { span.contains($0.lowerBound) }.map(source.literal)
    }
    #expect(identifiers.contains(["add-account-institution"]))
  }
}

/// Simulator screenshots, 10 Dec 2026: at the largest text on a small phone the bank picker's names
/// broke mid-word beside their logo ("Citiban-k", "Com-mercial"). At accessibility sizes the logo
/// goes above the name, which then has the row's whole width, as on Add account's own bank row.
@Suite("Add account: the bank picker's rows at accessibility sizes")
struct InstitutionPickerRowScanTests {
  @Test("the logo goes above the name at accessibility sizes, beside it otherwise")
  func stacked() throws {
    let source = try UXAuditSource.file("Nett/Features/Accounts/AddAccountSheet.swift")
    let picker = try UXAuditSource.view("InstitutionPicker", in: source)
    #expect(picker.contains(#"@Environment(\.dynamicTypeSize) private var typeSize"#))
    let row = try UXAuditSource.function("row", in: source)
    #expect(row.contains("if typeSize.isAccessibilitySize {"), "a stacked layout at accessibility sizes")
    #expect(row.contains("VStack(alignment: .leading"), "the name under the logo, leading")
    #expect(picker.contains("row(institution)"), "every picker row is laid out by it")
  }
}

/// Simulator screenshots, 10 Dec 2026: on the small phone the MCP server URL read "su-pabase.co" at
/// the default size and "qvyi-wmqswyert-" at the largest. SwiftUI hyphenates a word wider than its
/// line and offers no setting against it, and a hyphen inside a URL, a token or a command reads as
/// part of the value. Those values are shown by `MachineText`: UIKit's text view, told never to
/// hyphenate and to wrap at any character.
@Suite("Copyable values never gain a hyphen")
struct MachineTextScanTests {
  @Test("CopyRow shows its value with MachineText, never with Text")
  func copyRow() throws {
    let source = try UXAuditSource.file("Nett/Features/Settings/AgentsScreen.swift")
    let row = try UXAuditSource.view("CopyRow", in: source)
    #expect(row.contains("MachineText(value: value"))
    #expect(!row.contains("Text(value)"))
  }

  @Test("MachineText wraps at any character and turns hyphenation off")
  func neverHyphenates() throws {
    let source = try UXAuditSource.file("Nett/Components/MachineText.swift")
    #expect(source.matches(#"hyphenationFactor = 0"#).count == 1)
    #expect(source.matches(#"lineBreakMode = \.byCharWrapping"#).count == 2, "the text container and the paragraph")
    #expect(source.matches(#"isSelectable = true"#).count == 1, "a selection copies exactly the value")
  }
}

/// The same screenshots: "Spend-ing" and "Set-tings" broke beside their icons at the largest text.
@Suite("More and Settings stack their icon rows at accessibility sizes")
struct RowLabelScanTests {
  @Test("the list applies the row label style", arguments: ["Nett/App/MainTabView.swift", "Nett/Features/Settings/SettingsScreen.swift"])
  func applied(path: String) throws {
    let source = try UXAuditSource.file(path)
    #expect(source.matches(#"\.labelStyle\(\.row\)"#).count == 1)
  }
}

