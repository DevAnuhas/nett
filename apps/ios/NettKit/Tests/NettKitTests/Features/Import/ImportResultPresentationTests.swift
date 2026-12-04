import Foundation
import Testing
@testable import NettKit

/// The web's import result words (apps/web/src/lib/import/result.ts and the result components).
@Suite("Import: what the result screen says")
struct ImportResultPresentationTests {
  private let today = LocalDate("2026-12-03")!
  private func lkr(_ minor: Int64) -> Money { Money(minor: minor, currency: "LKR") }

  private func result(
    _ status: ImportStatus, held: HeldReason? = nil, failure: SelfCheckFailure? = nil, summary: ImportSummary? = nil,
    difference: Money? = nil, account: NamedRef? = NamedRef(id: "a1", name: "ComBank debit")
  ) -> ImportResult {
    ImportResult(
      importId: "i1", status: status, account: account, periodStart: "2026-11-01", periodEnd: "2026-11-30",
      opening: lkr(1_000_000), closing: lkr(1_250_000), difference: difference,
      selfCheck: failure.map { SelfCheckResult(ok: false, rowsChecked: 12, failure: $0) }, heldReason: held,
      summary: summary, verifiedAsOf: status == .reconciled ? "2026-11-30" : nil, createdAt: SampleData.now)
  }

  private func moneyFacts(_ facts: [ImportResultPresentation.Fact]) -> [String] {
    facts.map { fact in
      switch fact.value {
      case .money(let money): "\(fact.label): \(MoneyFormatter.format(money))\(fact.emphasis ? " !" : "")"
      case .text(let text): "\(fact.label): \(text)"
      }
    }
  }

  @Test("reconciled: to the cent, the balances, verified-to, and only what happened")
  func reconciled() {
    let summary = ImportSummary(rows: 24, matchedEstimates: 1, created: 3, feeLines: 2, questionsRaised: 2, openingAdjusted: true)
    let words = ImportResultPresentation(result(.reconciled, summary: summary), today: today)
    #expect(words.tone == .reconciled && words.isSuccess)
    #expect(words.title == "Reconciled to the cent")
    #expect(words.lead == "ComBank debit, 1–30 Nov. Every row adds up and your ledger now agrees with the bank.")
    #expect(moneyFacts(words.facts) == ["Opening balance: Rs 10,000.00", "Closing balance: Rs 12,500.00"])
    #expect(words.verifiedTo == "Verified to 30 Nov")
    #expect(words.happened.map(\.text) == [
      "24 rows checked against the running balance", "1 SMS estimate confirmed",
      "3 transactions added that no SMS had shown", "2 bank fees recorded", "2 questions for you",
      "Opening balance set from this first statement",
    ])
    #expect(words.happened.map(\.attention) == [false, false, false, false, true, false])
    #expect(words.questionsLabel == "Answer 2 questions")
    #expect(words.retryLabel == "Import another")
    #expect(words.banner == nil && words.accountId == "a1")
  }

  @Test("every count reads in the singular and the plural")
  func everyCount() {
    let one = ImportResultPresentation.summaryLines(
      ImportSummary(
        rows: 1, skippedDuplicates: 1, matchedEstimates: 1, created: 1, feesSplit: 1, feeLines: 1, transfersPaired: 1,
        refundsLinked: 1, fxReplaced: 1, flaggedNeverPosted: 1, questionsRaised: 1))
    #expect(one.map(\.text) == [
      "1 row checked against the running balance", "1 SMS estimate confirmed",
      "1 transaction added that no SMS had shown", "1 row was already in Nett from an earlier statement",
      "1 bank fee recorded", "1 ATM fee separated from the cash", "1 transfer between your accounts paired",
      "1 refund linked to the purchase", "1 foreign purchase set to the rupee amount charged",
      "1 estimate never reached the statement", "1 question for you",
    ])
    let many = ImportResultPresentation.summaryLines(ImportSummary(rows: 2, skippedDuplicates: 3, feesSplit: 2, flaggedNeverPosted: 4))
    #expect(many.map(\.text) == [
      "2 rows checked against the running balance", "3 rows were already in Nett from an earlier statement",
      "2 ATM fees separated from the cash", "4 estimates never reached the statement",
    ])
    #expect(ImportResultPresentation.summaryLines(ImportSummary(rows: 0)).isEmpty)
  }

  @Test("one question is answered as the question")
  func oneQuestion() {
    let words = ImportResultPresentation(result(.reconciled, summary: ImportSummary(rows: 3, questionsRaised: 1)), today: today)
    #expect(words.questionsLabel == "Answer the question")
    #expect(ImportResultPresentation(result(.reconciled, summary: ImportSummary(rows: 3)), today: today).questionsLabel == nil)
  }

  @Test("an unnamed account reads as Statement; a missing period is left out")
  func unnamed() {
    var unnamed = result(.reconciled, account: nil)
    unnamed.periodEnd = nil
    #expect(ImportResultPresentation(unnamed, today: today).lead.hasPrefix("Statement. Every row adds up"))
  }

  @Test("the same file again shows the earlier import with a banner")
  func duplicate() {
    let words = ImportResultPresentation(result(.reconciled), today: today, duplicate: true)
    #expect(words.banner == "You imported this exact file before. Nothing changed; this is that import.")
    #expect(words.tone == .reconciled)
    let bare = ImportResultPresentation(
      ImportResult(importId: nil, status: .duplicateFile, account: nil, createdAt: SampleData.now, previousImportId: "i0"),
      today: today)
    #expect(bare.banner != nil && bare.title == "Reconciled to the cent")
  }

  @Test("held on a row that doesn't add up: the row, the numbers and a fresh file")
  func rowBalance() {
    let failure = SelfCheckFailure.rowBalance(
      .init(seq: 7, txnDate: "2026-11-12", description: "SAMPLE   STORE\n40000004", expected: lkr(500_000), printed: lkr(470_000), difference: lkr(-30_000)))
    let words = ImportResultPresentation(result(.held, held: .selfCheckFailed(message: "x"), failure: failure), today: today)
    #expect(words.tone == .held && !words.isSuccess)
    #expect(words.title == "Held: Rs 300.00 doesn’t add up")
    #expect(words.lead == "Here’s why. Nothing in your ledger was changed.")
    #expect(words.context == "ComBank debit, 1–30 Nov")
    #expect(words.why == "Row 7 (12 Nov, SAMPLE STORE 40000004) prints a balance that the rows above it do not produce.")
    #expect(moneyFacts(words.facts) == [
      "The rows above add up to: Rs 5,000.00", "The statement prints: Rs 4,700.00", "Difference: −Rs 300.00 !",
    ])
    #expect(words.nextStep?.hasSuffix("keep this file and ask the bank.") == true)
    #expect(words.retryLabel == "Import a fresh file")
  }

  @Test("held on the closing balance of the file itself")
  func selfCheckClosing() {
    let failure = SelfCheckFailure.closing(.init(expected: lkr(100), printed: lkr(250), difference: lkr(150)))
    let words = ImportResultPresentation(result(.held, failure: failure), today: today)
    #expect(words.title == "Held: Rs 1.50 doesn’t add up")
    #expect(words.why == "The rows do not reach the closing balance the statement prints.")
    #expect(moneyFacts(words.facts).first == "The rows add up to: Rs 1.00")
    #expect(words.nextStep == "Download the statement again and import the fresh file.")
  }

  @Test("held on the opening balance: a statement in between is missing")
  func openingMismatch() {
    let reason = HeldReason.openingMismatch(
      .init(message: "m", statementOpening: lkr(900_000), ledgerVerifiedBalance: lkr(1_000_000), ledgerVerifiedAsOf: "2026-10-31", difference: lkr(-100_000)))
    let words = ImportResultPresentation(result(.held, held: reason), today: today)
    #expect(words.title == "Held: Rs 1,000.00 doesn’t add up")
    #expect(words.why == "This statement does not start where the verified history of ComBank debit ends. Usually a statement in between is missing.")
    #expect(moneyFacts(words.facts) == [
      "This statement opens at: Rs 9,000.00", "Verified by Nett on 31 Oct: Rs 10,000.00", "Difference: −Rs 1,000.00 !",
    ])
    #expect(words.nextStep == "Import the statement that covers the days after 31 Oct first, then this one again.")
    #expect(words.retryLabel == "Import the missing statement")
  }

  @Test("held on Nett's own closing: up to three suspect rows")
  func closingMismatch() {
    let reason = HeldReason.closingMismatch(
      .init(message: "m", statementClosing: lkr(100), ledgerClosing: lkr(400), difference: lkr(-300), suspects: ["row 3", "row 9", "row 11", "row 12"]))
    let words = ImportResultPresentation(result(.held, held: reason), today: today)
    #expect(words.title == "Held: Rs 3.00 doesn’t add up")
    #expect(moneyFacts(words.facts) == [
      "The statement closes at: Rs 1.00", "Nett would close at: Rs 4.00", "Difference: −Rs 3.00 !",
      "Rows to look at: row 3", ": row 9", ": row 11",
    ])
    #expect(words.why?.hasSuffix("This is Nett’s fault, not yours, and it has been recorded.") == true)
    #expect(words.retryLabel == "Import another file")
  }

  @Test("held before Nett starts counting: the web's words, nothing imported")
  func heldBeforeTrackFrom() {
    let before = ImportResultPresentation(
      result(.held, held: .beforeTrackFrom(.init(message: "m", trackFrom: "2026-11-01", lastRowDate: "2026-10-31"))),
      today: today)
    #expect(before.title == "Held: before Nett starts counting")
    #expect(before.why == "Nett starts counting from 1 Nov, and this statement ends on 31 Oct. Nothing was imported.")
    #expect(before.nextStep == "Import a statement that covers 1 Nov or later.")
    #expect(before.facts.isEmpty && before.retryLabel == "Import another file")
  }

  @Test("held as already verified, for an unknown account, or another currency")
  func heldWithoutNumbers() {
    let older = ImportResultPresentation(
      result(.held, held: .olderThanVerified(.init(message: "m", verifiedAsOf: "2026-11-30", lastRowDate: "2026-10-31"))), today: today)
    #expect(older.title == "Held: already verified")
    #expect(older.why == "ComBank debit is verified to 30 Nov, and this statement ends on 31 Oct. It has nothing new.")
    #expect(older.facts.isEmpty && older.retryLabel == "Import a newer statement")

    let unknown = ImportResultPresentation(
      result(.held, held: .unknownAccount(message: "m", accountRef: "••4417"), account: nil), today: today)
    #expect(unknown.title == "Held: account not set up yet")
    #expect(unknown.why == "This statement is for account ••4417, which Nett does not know yet.")
    #expect(unknown.context == "Unknown account, 1–30 Nov")
    #expect(unknown.nextStep == "Add it as an account, then import this file again.")

    let currency = ImportResultPresentation(result(.held, held: .currencyMismatch(message: "m")), today: today)
    #expect(currency.title == "Held: different currency")
    #expect(currency.nextStep == "Check you picked the right statement for this account.")
  }

  @Test("held with only a message falls back to the message and the difference")
  func heldFallback() {
    let words = ImportResultPresentation(
      result(.held, held: .selfCheckFailed(message: "Overlap is not contiguous."), difference: lkr(-12_500)), today: today)
    #expect(words.title == "Held: Rs 125.00 doesn’t add up")
    #expect(words.why == "Overlap is not contiguous.")
    let bare = ImportResultPresentation(result(.held), today: today)
    #expect(bare.title == "Held: the file doesn’t add up")
    #expect(bare.why == "The statement does not add up with itself.")
  }

  @Test("failed: nothing matched, and which files Nett reads")
  func failed() {
    let words = ImportResultPresentation(result(.failed, held: .unsupported(message: "m"), account: nil), today: today)
    #expect(words.tone == .failed && !words.isSuccess)
    #expect(words.title == "Nett couldn’t read this file")
    #expect(words.lead == "It was kept, but no bank format matched it, so nothing in your ledger changed.")
    #expect(words.readableFormats == ["ComBank: the CSV statement from Internet Banking", "Sampath: the XLSX statement from Vishwa"])
    #expect(words.retryLabel == "Try another file")
  }

  @Test("a status from a newer server is not passed off as reconciled")
  func unknownStatus() {
    let words = ImportResultPresentation(result(.unknown("partial")), today: today)
    #expect(words.tone == .held && !words.isSuccess)
    #expect(words.title == "Imported by a newer Nett")
  }

  @Test("statuses have the web's labels")
  func statusLabels() {
    #expect(ImportStatus.known.map(ImportResultPresentation.statusLabel) == ["Reconciled", "Held", "Not read", "Already imported"])
  }

  @Test("verification chips: verified-to (stale after 7 days), or no statement yet, and the estimates after it")
  func chips() {
    let fresh = VerificationChips(.init(id: "a", name: "A", verifiedAsOf: "2026-11-30", estimatedSince: "2026-12-01", pendingCount: 2), today: today)
    #expect(fresh.verified == "Verified to 30 Nov" && !fresh.isStale && fresh.isVerified)
    #expect(fresh.estimates == "Estimated since 1 Dec")
    let stale = VerificationChips(.init(id: "a", name: "A", verifiedAsOf: "2026-11-25", estimatedSince: nil, pendingCount: 1), today: today)
    #expect(stale.isStale && stale.estimates == "1 estimate")
    let edge = VerificationChips(.init(id: "a", name: "A", verifiedAsOf: "2026-11-26", estimatedSince: nil, pendingCount: 3), today: today)
    #expect(!edge.isStale && edge.estimates == "3 estimates")
    let none = VerificationChips(.init(id: "a", name: "A", verifiedAsOf: nil, estimatedSince: nil, pendingCount: 0), today: today)
    #expect(none.verified == "No statement yet" && !none.isVerified && none.estimates == nil)
  }
}
