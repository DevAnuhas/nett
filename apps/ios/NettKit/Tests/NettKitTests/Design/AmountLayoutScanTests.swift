import Foundation
import Testing

/// Owner, 9 Dec 2026: "amounts must never wrap", everywhere; UX audit, 9 Dec 2026: rows built as
/// `HStack { VStack(name…); Spacer; amount }` share their width three ways, so titles wrapped at a
/// third of the row ("Vegetables at / the market") with a gap before the amount. A name beside an
/// amount is `NameAmountRow`; a sentence with amounts in it is `AmountSentence`; a lone amount is
/// `AmountText` / `MoneyText`. These scans keep hand-built rows and raw amount text from coming back.
@Suite("Design: names beside amounts and sentences with amounts use the shared views")
struct AmountLayoutScanTests {
  static let folders = ["Nett", "NettWidgets", "NettShare", "Shared"]

  /// Folders whose sentences with amounts were moved to `AmountSentence` (9 Dec 2026).
  static let sentenceFolders = [
    "Nett/Features/Questions", "Nett/Features/People", "Nett/Features/Rules", "Nett/Features/Spending",
    "Nett/Features/Plan", "Nett/Features/Timeline", "NettShare",
  ]

  /// An `HStack` that puts an amount after a `Spacer` beside other content: the shape `NameAmountRow`
  /// replaces. A stack that contains a `NameAmountRow` (a row with a chevron after it) is fine.
  static func handBuiltRows(in source: SwiftSource) -> [Int] {
    source.spans(of: #"(?<![A-Za-z0-9_.])HStack(?=\s*[({])"#).compactMap { span in
      let body = source.text(span)
      let spacer = body.range(of: #"\bSpacer\s*\("#, options: .regularExpression) != nil
      let amount = body.range(of: #"\b(MoneyText|AmountText)\s*\("#, options: .regularExpression) != nil
      return spacer && amount && !body.contains("NameAmountRow") ? source.line(at: span.lowerBound) : nil
    }
  }

  @Test("no row puts an amount after a Spacer in an HStack: it is a NameAmountRow")
  func noHandBuiltRows() throws {
    let sources = try SwiftSource.files(in: Self.folders)
    #expect(sources.count > 60, "the scan reads the app")
    for source in sources {
      let lines = Self.handBuiltRows(in: source)
      #expect(lines.isEmpty, "\(source.path): lines \(lines)")
    }
  }

  @Test(
    "the rows the audit named are NameAmountRows",
    arguments: [
      ("Nett/Features/Accounts/PlacesViews.swift", "PlacesTransactionRow"),
      ("Nett/Features/People/PeopleScreen.swift", "PersonRow"),
      ("Nett/Features/Questions/ExplainSection.swift", "ExplainSection"),
      ("Nett/Features/Timeline/TimelineScreen.swift", "TimelineRowView"),
    ])
  func namedRows(_ path: String, _ view: String) throws {
    let source = try #require(try SwiftSource.files(in: Self.folders).first { $0.path == path }, "\(path) is gone")
    let declaration = try #require(source.structs.first { $0.name == view }, "\(view) is gone")
    #expect(source.text(declaration.span).contains("NameAmountRow"), "\(view)")
  }

  @Test("no Text is read with speakingAmounts in these folders: a sentence with amounts is an AmountSentence")
  func sentences() throws {
    for source in try SwiftSource.files(in: Self.sentenceFolders) {
      let spoken = source.matches(#"\.speakingAmounts\(of:"#)
      #expect(spoken.isEmpty, "\(source.path): lines \(spoken.map { source.line(at: $0.lowerBound) })")
      let formatted = source.matches(#"Text\(\s*MoneyFormatter\.format\("#)
      #expect(formatted.isEmpty, "\(source.path): lines \(formatted.map { source.line(at: $0.lowerBound) }): use AmountText")
    }
  }

  /// Sentences that carry amounts, by the expression that makes them, and the file that shows them.
  @Test(
    "each sentence with amounts is drawn by AmountSentence",
    arguments: [
      ("Nett/Features/Questions/QuestionCards.swift", #"QuestionText\.groupFacts\("#),
      ("Nett/Features/Questions/QuestionCards.swift", #"question\.prompt\b"#),
      ("Nett/Features/Questions/QuestionCashCountSheet.swift", #"CashCountWording\.preview\("#),
      ("Nett/Features/Questions/QuestionCashCountSheet.swift", #"step\.question\.prompt\b"#),
      ("Nett/Features/Timeline/TransactionDetailSheet.swift", #"fact\.value\b"#),
      ("Nett/Features/Plan/PlanningScreen.swift", #"proposal\.sentence\b"#),
      ("Nett/Features/Plan/PlanningScreen.swift", #"PlanWording\.incomeLine\("#),
      ("Nett/Features/Plan/PlanningScreen.swift", #"model\.savingsSentence\b"#),
      ("Nett/Features/Plan/PlanningScreen.swift", #"PlanWording\.budgetLine\("#),
    ])
  func sentenceSites(_ path: String, _ expression: String) throws {
    let source = try #require(try SwiftSource.files(in: Self.folders).first { $0.path == path }, "\(path) is gone")
    let uses = source.matches(expression)
    #expect(!uses.isEmpty, "\(path): \(expression) is gone (update this list)")
    let sentences = source.spans(of: #"(?<![A-Za-z0-9_.])AmountSentence(?=\()"#)
    for use in uses {
      #expect(
        sentences.contains { $0.contains(use.lowerBound) },
        "\(path):\(source.line(at: use.lowerBound)): \(expression) outside AmountSentence")
    }
  }

  /// Review of #117, 10 Dec 2026: the widget's "Over by Rs … today" was held to one line shrinking to
  /// 60%, which could still cut a large amount short, though its comment said never. It may now wrap
  /// onto a second line between its words, and shrinks as far as a lone amount may before anything
  /// is cut.
  @Test("the widget's over-by sentence keeps its amount whole, may take two lines, shrinks before it cuts, and is amber")
  func widgetOverBy() throws {
    let source = try #require(try SwiftSource.files(in: ["NettWidgets"]).first { $0.path == "NettWidgets/SafeToSpendViews.swift" })
    let sentences = UXAuditSource.chains(of: "AmountSentence", in: source).filter { $0.contains("HeroText.overBy(") }
    #expect(sentences.count == 1)
    for sentence in sentences {
      #expect(sentence.contains(".lineLimit(2)"))
      #expect(sentence.contains(".minimumScaleFactor(AmountDisplay.lastResortScale)"))
      #expect(!sentence.contains(".lineLimit(1)"))
      // Amber, like Home's hero: over today's share is a warning, not an error (owner, 4 Dec 2026).
      #expect(sentence.contains(".foregroundStyle(Color.palette.status(HeroText.overByRole))"))
      #expect(!sentence.contains("palette.danger"))
    }
  }

  @Test("the share extension's amounts are AmountText: one line, read in words")
  func shareAmounts() throws {
    let source = try #require(try SwiftSource.files(in: ["NettShare"]).first { $0.path == "NettShare/ShareImportView.swift" })
    #expect(!source.matches(#"AmountText\(money\)"#).isEmpty)
  }

  // MARK: The scan itself

  @Test("the row scan catches a hand-built row and passes a NameAmountRow with a chevron")
  func scanCatches() {
    func lines(_ text: String) -> [Int] { Self.handBuiltRows(in: SwiftSource(path: "Nett/Sample.swift", text: text)) }
    #expect(
      lines(
        """
        HStack(alignment: .firstTextBaseline) {
          VStack { Text(name) }
          Spacer(minLength: 8)
          MoneyText(money: amount)
        }
        """
      ) == [1])
    #expect(
      lines(
        """
        HStack {
          NameAmountRow { Text(name) } amount: { MoneyText(money: amount) }
          Spacer()
          RowChevron()
        }
        """
      ).isEmpty)
    #expect(lines(#"HStack { Text("Spacer( MoneyText(") ; Spacer() ; Image(systemName: "x") }"#).isEmpty)
  }
}
