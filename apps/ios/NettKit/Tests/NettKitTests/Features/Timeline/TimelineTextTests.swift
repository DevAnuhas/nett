import Foundation
import Testing
@testable import NettKit

/// The web's own cases (apps/web/src/lib/timeline/row-title.test.ts, subtitle.test.ts,
/// lib/format/dates.ts), so both apps title and group rows alike.
@Suite("Timeline: row titles, subtitles and dates")
struct TimelineTextTests {
  private let places = ["ComBank Savings", "Sampath Savings", "Cash"]

  private func title(
    _ description: String, merchant: String? = nil, kind: TxnKind = .purchase,
    counterpart: String = "Uncategorised", places: [String]? = nil
  ) -> String {
    TimelineText.title(
      merchant: merchant, description: description, kind: kind, counterpartLabel: counterpart,
      ownPlaces: places ?? self.places)
  }

  // MARK: isBankReference

  @Test(
    "a reference number on its own or with the codes banks print around it is a reference",
    arguments: [
      "100000000001", "8000000001", "99999999", "100000000001:Int.Pd:03-11-2026 to 02-12-2026",
      "100000000001:INT.PD:03-11-2026 TO 02-12-2026", "IB CEFT CHGS 100000000001", "IB CEFT CHG 8000000001",
      "SET_QUA_CHRG_202611_1", "  100000000001  ",
    ])
  func references(text: String) {
    #expect(TimelineText.isBankReference(text))
  }

  @Test(
    "words are never a reference, even beside a reference number",
    arguments: [
      "SAMPLE PHARMACY", "DIGITAL BANKING DIVISION", "IB CEFT CHGS SAMPLE LANDLORD", "SAMPLE CAFE 40000001",
      "eCom PAYPAL 12345678", "ATM CHGS 12345678", "K PERERA", "CREDIT TO A/C ••4417", "INTEREST",
      "Fee:Service Charge01-10-2026 TO 31-10-2026", "Fee: SMS_Alerts_202611_0700000000", "Cash, untracked",
    ])
  func words(text: String) {
    #expect(!TimelineText.isBankReference(text))
  }

  @Test(
    "a reference needs a reference number: dates, short numbers and codes alone are not one",
    arguments: ["03-11-2026 to 02-12-2026", "12345", "IB CEFT CHGS", "A1B2C3D4E5", "", "   ", ":::"])
  func needsNumber(text: String) {
    #expect(!TimelineText.isBankReference(text))
  }

  @Test("digits outside ASCII do not make a reference number (JavaScript's \\d is ASCII only)")
  func asciiDigitsOnly() {
    #expect(!TimelineText.isBankReference("١٢٣٤٥٦٧٨"))
    // Full-width digits fold to ASCII under NFKC, as on the web.
    #expect(TimelineText.isBankReference("１２３４５６７８"))
  }

  @Test("a word of four or more letters outside the codes is never a reference")
  func anyWordBreaksIt() {
    for word in ["Rent", "SALARY", "Ceylon", "CHARGES"] {
      #expect(!TimelineText.isBankReference("\(word) 100000"))
      #expect(!TimelineText.isBankReference("100000000001:\(word)"))
    }
  }

  // MARK: title

  @Test("interest is named by its kind or its category")
  func interest() {
    let raw = "100000000001:Int.Pd:03-11-2026 to 02-12-2026"
    #expect(title(raw, kind: .interest, counterpart: "Interest") == "Interest")
    #expect(title(raw, kind: .income, counterpart: "Interest") == "Interest")
  }

  @Test("a bank fee is named by its kind or its category")
  func fee() {
    #expect(title("IB CEFT CHGS 100000000001", kind: .fee, counterpart: "Bank fees") == "Bank fee")
    #expect(title("100000000001", kind: .purchase, counterpart: "Bank fees") == "Bank fee")
  }

  @Test("a transfer between the owner's own places is named in its direction")
  func ownTransfer() {
    #expect(title("100000000001", kind: .transfer, counterpart: "To Sampath Savings") == "Transfer to Sampath Savings")
    #expect(title("8000000001", kind: .transfer, counterpart: "From ComBank Savings") == "Transfer from ComBank Savings")
  }

  @Test("the raw text stays when the other side is not an own place, or the places are unknown")
  func notOwnPlace() {
    #expect(title("100000000001", kind: .transfer, counterpart: "To Sample Landlord") == "100000000001")
    #expect(title("100000000001", kind: .settlement, counterpart: "To Cash") == "100000000001")
    #expect(
      TimelineText.title(
        merchant: nil, description: "100000000001", kind: .transfer, counterpartLabel: "To Sampath Savings",
        ownPlaces: nil) == "100000000001")
  }

  @Test("the raw text stays when Nett knows nothing that names the row")
  func nothingKnown() {
    #expect(title("100000000001", kind: .transfer, counterpart: "Unidentified") == "100000000001")
    #expect(title("99999999", counterpart: "Groceries") == "99999999")
  }

  @Test("words are never retitled, whatever the facts")
  func wordsKept() {
    #expect(title("IB CEFT CHGS SAMPLE LANDLORD", kind: .fee, counterpart: "Bank fees") == "IB CEFT CHGS SAMPLE LANDLORD")
    #expect(title("INTEREST", kind: .interest, counterpart: "Interest") == "INTEREST")
    #expect(title("Savings for November", kind: .transfer, counterpart: "To Sampath Savings") == "Savings for November")
  }

  @Test("the merchant is the title when there is one")
  func merchantFirst() {
    #expect(title("PURCHASE   SAMPLE BAKERY", merchant: "SAMPLE BAKERY", kind: .fee) == "SAMPLE BAKERY")
  }

  @Test("the detail sheet says what the bank recorded under a plain title")
  func recordedAs() throws {
    var detail = try #require(SampleData.transactionDetails.first)
    detail.merchant = nil
    detail.description = "IB CEFT CHGS 100000000001"
    detail.kind = .fee
    let plain = TimelineText.title(for: detail, ownPlaces: places)
    #expect(plain == "Bank fee")
    #expect(TimelineText.recordedAs(for: detail, title: plain) == "Recorded as IB CEFT CHGS 100000000001")
    detail.description = "SAMPLE BAKERY"
    #expect(TimelineText.recordedAs(for: detail, title: TimelineText.title(for: detail, ownPlaces: places)) == nil)
  }

  // MARK: subtitle

  @Test("what the Cash row already says is dropped: \"Cash, untracked\" over Cash leaves nothing")
  func cashUntracked() {
    #expect(TimelineText.subtitle(title: "Cash, untracked", parts: ["Cash, untracked", "Cash"]) == nil)
  }

  @Test("a part equal to the title is dropped, whatever its case or spacing")
  func equalToTitle() {
    #expect(TimelineText.subtitle(title: "Sample Bakery", parts: ["sample  BAKERY", "ComBank Everyday"]) == "ComBank Everyday")
  }

  @Test("a part whose every word was already said is dropped")
  func alreadySaid() {
    #expect(
      TimelineText.subtitle(title: "Transfer to Sampath Savings", parts: ["To Sampath Savings", "ComBank Everyday"])
        == "ComBank Everyday")
    #expect(TimelineText.subtitle(title: "Sample Fuel", parts: ["Transport", "transport"]) == "Transport")
    #expect(TimelineText.subtitle(title: "Lunch with Ama and Kamal", parts: ["Ama and Kamal", "Cash"]) == "Cash")
  }

  @Test("a part that adds a word is kept whole: names are never cut")
  func keptWhole() {
    #expect(TimelineText.subtitle(title: "Kamal", parts: ["Kamal owes me", "Cash"]) == "Kamal owes me, Cash")
    #expect(TimelineText.subtitle(title: "ComBank ATM", parts: ["Cash", "ComBank Everyday"]) == "Cash, ComBank Everyday")
  }

  @Test("normal rows are unchanged")
  func normal() {
    #expect(
      TimelineText.subtitle(title: "Sample Supermarket", parts: ["Groceries", "ComBank savings"])
        == "Groceries, ComBank savings")
    #expect(
      TimelineText.subtitle(title: "Sample Mobile", parts: ["Phone & internet, split with 3 people", "Sampath Savings"])
        == "Phone & internet, split with 3 people, Sampath Savings")
  }

  @Test("missing and blank parts are skipped, and nothing is nil rather than an empty line")
  func blanks() {
    #expect(TimelineText.subtitle(title: "Sample Bakery", parts: [nil, "  ", "Groceries"]) == "Groceries")
    #expect(TimelineText.subtitle(title: "Sample Bakery", parts: []) == nil)
    #expect(TimelineText.subtitle(title: "Sample Bakery", parts: [nil, ""]) == nil)
  }

  @Test("a plural is the same word, but short words and double s are left alone")
  func plurals() {
    #expect(TimelineText.subtitle(title: "Bank fee", parts: ["Bank fees", "ComBank Everyday"]) == "ComBank Everyday")
    #expect(TimelineText.subtitle(title: "Sample Gift", parts: ["Gifts", "Cash"]) == "Cash")
    #expect(TimelineText.subtitle(title: "Bu", parts: ["Bus"]) == "Bus")
    #expect(TimelineText.subtitle(title: "Sample Clas", parts: ["Class"]) == "Class")
  }

  @Test("words compare across scripts and digits, not only ASCII")
  func scripts() {
    #expect(TimelineText.subtitle(title: "Café Sample", parts: ["CAFÉ", "Wallet 2"]) == "Wallet 2")
    #expect(TimelineText.subtitle(title: "Cafe\u{301} Sample", parts: ["CAF\u{C9}", "Cash"]) == "Cash")
    #expect(TimelineText.subtitle(title: "සාම්පල් කඩේ", parts: ["සාම්පල් කඩේ", "Cash"]) == "Cash")
  }

  @Test("the place is named on the full timeline and left out on its own")
  func placePart() {
    let comBank = NamedRef(id: "a1", name: "ComBank Everyday")
    #expect(TimelineText.placePart(comBank, scopedTo: nil) == "ComBank Everyday")
    #expect(TimelineText.placePart(comBank, scopedTo: "a1") == nil)
    #expect(TimelineText.placePart(comBank, scopedTo: "a2") == "ComBank Everyday")
    #expect(TimelineText.placePart(nil, scopedTo: nil) == nil)
    #expect(TimelineText.placePart(nil, scopedTo: "a1") == nil)
  }

  // MARK: dates

  private func day(_ text: String) throws -> LocalDate { try #require(LocalDate(text)) }

  @Test("day headings: Today, Yesterday, Tomorrow, then the short weekday and date")
  func dayHeadings() throws {
    let today = try day("2026-12-03")
    #expect(TimelineText.dayHeading(today, today: today) == "Today")
    #expect(TimelineText.dayHeading(try day("2026-12-02"), today: today) == "Yesterday")
    #expect(TimelineText.dayHeading(try day("2026-12-04"), today: today) == "Tomorrow")
    #expect(TimelineText.dayHeading(try day("2026-12-01"), today: today) == "Tue 1 Dec")
    #expect(TimelineText.dayHeading(try day("2026-11-30"), today: today) == "Mon 30 Nov")
    #expect(TimelineText.dayHeading(try day("2025-12-31"), today: today) == "Wed 31 Dec 2025")
    #expect(TimelineText.dayHeading(try day("1969-12-31"), today: today) == "Wed 31 Dec 1969")
  }

  @Test("short dates add the year only outside today's year")
  func shortDates() throws {
    let today = try day("2026-12-03")
    #expect(TimelineText.shortDate(try day("2026-11-30"), today: today) == "30 Nov")
    #expect(TimelineText.shortDate(try day("2025-12-30"), today: today) == "30 Dec 2025")
    #expect(DayText.shortDate("not a date", today: today) == "not a date")
  }

  @Test("statement periods read like the web's")
  func periods() throws {
    let today = try day("2026-12-03")
    #expect(TimelineText.period(start: "2026-11-01", end: "2026-11-30", today: today) == "1–30 Nov")
    #expect(TimelineText.period(start: "2026-08-01", end: "2026-11-30", today: today) == "1 Aug – 30 Nov")
    #expect(TimelineText.period(start: "2025-12-01", end: "2026-01-31", today: today) == "1 Dec 2025 – 31 Jan 2026")
    #expect(TimelineText.period(start: "2025-11-01", end: "2025-11-30", today: today) == "1–30 Nov 2025")
    #expect(TimelineText.period(start: "2026-11-30", end: "2026-11-30", today: today) == "30 Nov")
    #expect(TimelineText.period(start: nil, end: "2026-11-30", today: today) == nil)
  }

  @Test("times are in the owner's time zone")
  func times() throws {
    let colombo = try #require(TimeZone(identifier: "Asia/Colombo"))
    let instant = try #require(Instant.parse("2026-11-30T09:04:00Z"))
    let text = TimelineText.time(instant, timeZone: colombo).replacingOccurrences(of: "\u{202F}", with: " ")
    #expect(text == "2:34 PM")
  }

  @Test("an empty place says it has nothing yet, in words that fit the kind of place")
  func emptyPlace() {
    let cash = TimelineScope(.account, id: "a", name: "Cash")
    let ama = TimelineScope(.person, id: "p", name: "Ama")
    let groceries = TimelineScope(.category, id: "c", name: "Groceries")
    #expect(TimelineText.emptyTitle(cash) == "Nothing in Cash yet")
    #expect(TimelineText.emptyTitle(ama) == "Nothing with Ama yet")
    #expect(TimelineText.emptyTitle(groceries) == "Nothing in Groceries yet")
    #expect(TimelineText.emptyDescription(cash) == "Its SMS alerts and imported statements appear here, newest first.")
    #expect(TimelineText.emptyDescription(ama) == "Money you share with Ama appears here, newest first.")
    #expect(TimelineText.emptyDescription(groceries) == "Payments filed as Groceries appear here, newest first.")
  }
}
