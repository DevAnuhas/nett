import Foundation
import Testing
@testable import NettKit

@Suite("Coding support: instants, dates, Nullable, JSONValue, open enums")
struct CodingSupportTests {
  // MARK: Instants

  @Test("an instant with Z and milliseconds parses to the exact time")
  func instantZulu() throws {
    let date = try ModelFixture.instant("2026-11-30T09:04:00.123Z")
    #expect(abs(date.timeIntervalSince1970 - 1_796_029_440.123) < 0.000_001)
  }

  @Test("an offset instant equals the same moment in UTC")
  func instantOffset() throws {
    let colombo = try ModelFixture.instant("2026-11-16T06:12:00+05:30")
    let utc = try ModelFixture.instant("2026-11-16T00:42:00Z")
    #expect(colombo == utc)
  }

  @Test(
    "instant spellings the server or Postgres may send all parse",
    arguments: [
      "2026-11-16T00:42:00Z", "2026-11-16T00:42:00.000Z", "2026-11-16T00:42:00.000000+00:00",
      "2026-11-16T06:12:00+0530", "2026-11-16T05:42:00+05", "2026-11-16 00:42:00+00",
      "2026-11-15T19:42:00-05:00", "2026-11-16t00:42:00z",
    ])
  func instantSpellings(text: String) throws {
    let date = try #require(Instant.parse(text))
    #expect(date == (try ModelFixture.instant("2026-11-16T00:42:00Z")))
  }

  @Test("fractions of any length keep sub-millisecond precision, and re-encode unchanged")
  func instantFraction() throws {
    let micro = try ModelFixture.instant("2026-11-16T00:44:12.345678+00:00")
    let base = try ModelFixture.instant("2026-11-16T00:44:12Z")
    #expect(abs(micro.timeIntervalSince(base) - 0.345678) < 0.000_001)
    #expect(Instant.format(micro) == "2026-11-16T00:44:12.345678Z")
    #expect(Instant.parse(Instant.format(micro)) == micro)
    let nanos = try ModelFixture.instant("2026-11-16T00:44:12.123456789Z")
    #expect(Instant.format(nanos) == "2026-11-16T00:44:12.123457Z")
  }

  @Test(
    "malformed or ambiguous instants are refused",
    arguments: [
      "", "2026-11-16", "2026-11-16T00:42:00", "2026-11-16T00:42Z", "2026-02-30T00:00:00Z",
      "2026-13-01T00:00:00Z", "2026-11-16T24:00:00Z", "2026-11-16T00:60:00Z", "2026-11-16T00:42:00.Z",
      "2026-11-16T00:42:00Z trailing", "2026-11-16T00:42:00+5:30", "2026-11-16T00:42:00+24:00", "yesterday",
    ])
  func instantRefused(text: String) {
    #expect(Instant.parse(text) == nil)
  }

  @Test("instants are written like JavaScript's toISOString: UTC with milliseconds")
  func instantFormat() throws {
    #expect(Instant.format(try ModelFixture.instant("2026-11-16T06:12:00.123+05:30")) == "2026-11-16T00:42:00.123Z")
    #expect(Instant.format(Date(timeIntervalSince1970: 0)) == "1970-01-01T00:00:00.000Z")
    #expect(Instant.format(Date(timeIntervalSince1970: -1.5)) == "1969-12-31T23:59:58.500Z")
    #expect(Instant.format(try ModelFixture.instant("2028-02-29T23:59:59.001Z")) == "2028-02-29T23:59:59.001Z")
  }

  @Test("JSONDecoder.nett refuses an instant without an offset with a decoding error")
  func decoderRefusesNaiveInstant() {
    let json = #"{"kind":"declined","at":"2026-11-16T00:40:00","accountName":null,"text":"x"}"#
    #expect(throws: DecodingError.self) {
      try JSONDecoder.nett.decode(TransactionEvent.self, from: Data(json.utf8))
    }
  }

  // MARK: LocalDate

  @Test(
    "LocalDate accepts real dates only",
    arguments: [
      ("2026-12-04", true), ("2028-02-29", true), ("2026-02-29", false), ("2100-02-29", false),
      ("2000-02-29", true), ("2026-11-31", false), ("2026-13-01", false), ("2026-00-10", false),
      ("2026-1-01", false), ("2026-01-01T00:00", false), ("", false), ("0000-01-01", false),
    ])
  func localDateValidity(text: String, valid: Bool) {
    #expect((LocalDate(text) != nil) == valid)
  }

  @Test("LocalDate arithmetic crosses months, years and leap days")
  func localDateArithmetic() throws {
    let date = try #require(LocalDate("2026-12-31"))
    #expect(date.adding(days: 1).description == "2027-01-01")
    #expect(try #require(LocalDate("2028-02-28")).adding(days: 1).description == "2028-02-29")
    #expect(try #require(LocalDate("2028-03-01")).adding(days: -1).description == "2028-02-29")
    #expect(try #require(LocalDate("2026-11-25")).days(until: try #require(LocalDate("2026-12-24"))) == 29)
    #expect(try #require(LocalDate("1970-01-01")).daysSinceEpoch == 0)
    #expect(try #require(LocalDate("2026-11-25")) < date)
  }

  @Test("today in the owner's time zone can be a different date than in UTC")
  func localDateInTimeZone() throws {
    let now = try ModelFixture.instant("2026-12-03T20:00:00Z")
    let colombo = try #require(TimeZone(identifier: "Asia/Colombo"))
    #expect(LocalDate(containing: now, in: colombo).description == "2026-12-04")
    #expect(LocalDate(containing: now, in: try #require(TimeZone(identifier: "UTC"))).description == "2026-12-03")
    #expect(LocalDate(containing: Date(timeIntervalSince1970: -1), in: try #require(TimeZone(identifier: "UTC")))
      .description == "1969-12-31")
  }

  @Test("LocalDate codes as a YYYY-MM-DD string and refuses anything else")
  func localDateCoding() throws {
    let date = try #require(LocalDate(year: 2026, month: 12, day: 4))
    #expect(String(decoding: try JSONEncoder.nett.encode(date), as: UTF8.self) == #""2026-12-04""#)
    #expect(try JSONDecoder.nett.decode(LocalDate.self, from: Data(#""2026-12-04""#.utf8)) == date)
    #expect(date.dateComponents == DateComponents(year: 2026, month: 12, day: 4))
    #expect(throws: DecodingError.self) { try JSONDecoder.nett.decode(LocalDate.self, from: Data(#""4 Dec""#.utf8)) }
  }

  // MARK: Nullable

  @Test("Nullable keeps missing, null and a value apart when decoding")
  func nullableDecoding() throws {
    let missing = try JSONDecoder.nett.decode(EditTransactionInput.self, from: Data("{}".utf8))
    let null = try JSONDecoder.nett.decode(EditTransactionInput.self, from: Data(#"{"projectId":null}"#.utf8))
    let value = try JSONDecoder.nett.decode(EditTransactionInput.self, from: Data(#"{"projectId":"j1"}"#.utf8))
    #expect(missing.projectId == nil)
    #expect(null.projectId == .null)
    #expect(value.projectId == .value("j1"))
    #expect(value.projectId?.value == "j1")
  }

  @Test("Nullable writes nothing for nil, null for .null and the value for .value")
  func nullableEncoding() throws {
    let input = EditTransactionInput(projectId: .null, description: "Lunch", note: .value("with Ama"))
    let object = try ModelFixture.encodedObject(input)
    #expect(object["projectId"] is NSNull)
    #expect(object["note"] as? String == "with Ama")
    #expect(object["description"] as? String == "Lunch")
    #expect(object.keys.sorted() == ["description", "note", "projectId"])
    #expect(try ModelFixture.encodedObject(EditTransactionInput()).isEmpty)
  }

  // MARK: JSONValue

  @Test("JSONValue round-trips any JSON and keeps whole numbers whole")
  func jsonValueRoundTrip() throws {
    let text = #"{"a":[1,2.5,"x",true,null,{"b":{}}],"big":9007199254740991,"neg":-3}"#
    let value = try JSONDecoder.nett.decode(JSONValue.self, from: Data(text.utf8))
    guard case .object(let object) = value else { Issue.record("not an object"); return }
    #expect(object["big"] == .integer(9_007_199_254_740_991))
    #expect(object["neg"] == .integer(-3))
    #expect(object["a"] == .array([.integer(1), .number(2.5), .string("x"), .bool(true), .null, .object(["b": .object([:])])]))
    #expect(try ModelFixture.roundTrip(value) == value)
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(value), try ModelFixture.json(text)))
  }

  // MARK: Open enums

  @Test("an open enum decodes known values to cases and keeps unknown ones verbatim")
  func openEnumDecoding() throws {
    let kinds = try JSONDecoder.nett.decode([AccountKind].self, from: Data(#"["bank","credit_card","crypto"]"#.utf8))
    #expect(kinds == [.bank, .creditCard, .unknown("crypto")])
    #expect(!kinds[2].isKnown && kinds[0].isKnown)
    #expect(String(decoding: try JSONEncoder.nett.encode(kinds), as: UTF8.self) == #"["bank","credit_card","crypto"]"#)
    #expect(AccountKind(rawValue: "wallet") == .wallet)
    #expect(TxnState(rawValue: "needs_review") == .needsReview)
    #expect(QuestionKind(rawValue: "brand_new").rawValue == "brand_new")
    #expect("\(InstitutionSupport.smsAndStatements)" == "sms_and_statements")
  }

  @Test("every known case of every open enum maps to a distinct string and back")
  func openEnumsAreBijective() {
    func check<T: OpenStringEnum>(_ type: T.Type, count: Int) {
      let raws = T.known.map(\.rawValue)
      #expect(raws.count == count, "\(T.self)")
      #expect(Set(raws).count == raws.count, "\(T.self) has duplicate strings")
      for value in T.known { #expect(T.resolve(value.rawValue) == value) }
    }
    check(AccountKind.self, count: 10)
    check(SystemRole.self, count: 13)
    check(TxnState.self, count: 4)
    check(TxnKind.self, count: 17)
    check(TxnSource.self, count: 6)
    check(ClearState.self, count: 3)
    check(QuestionKind.self, count: 10)
    check(ActorType.self, count: 5)
    check(TokenScope.self, count: 2)
    check(EvidenceRole.self, count: 5)
    check(TransactionLinkKind.self, count: 4)
    check(TransactionLinkDirection.self, count: 2)
    check(TransactionEventKind.self, count: 2)
    check(ImportStatus.self, count: 4)
    check(RuleMatchField.self, count: 2)
    check(RuleMatchOp.self, count: 3)
    check(RuleDirection.self, count: 3)
    check(RuleOrigin.self, count: 4)
    check(SavingsMode.self, count: 3)
    check(SavingsStatus.self, count: 4)
    check(HoldingKind.self, count: 3)
    check(ProjectStatus.self, count: 3)
    check(InstitutionKind.self, count: 2)
    check(InstitutionSupport.self, count: 3)
    check(AuditOutcome.self, count: 3)
  }

  @Test("input-only enums send exactly the contract's strings")
  func closedEnumStrings() {
    #expect(MoneyDirection.allCases.map(\.rawValue) == ["out", "in"])
    #expect(AliasKind.allCases.map(\.rawValue) == ["card_last4", "account_number", "account_suffix", "payee_pattern"])
    #expect(SettleDirection.allCases.map(\.rawValue) == ["they_paid_me", "i_paid_them"])
    #expect(SpendingGroupBy.allCases.map(\.rawValue) == ["category", "merchant", "project", "day"])
    #expect(GoalTargetMode.allCases.map(\.rawValue) == ["fixed", "per_unit"])
    #expect(PriceSource.allCases.map(\.rawValue) == ["manual", "agent", "fetched"])
    #expect(SavingsDecision.allCases.map(\.rawValue) == ["confirm", "skip"])
    #expect(PushEnvironment.allCases.map(\.rawValue) == ["development", "production"])
    #expect(EntrySource.allCases.map(\.rawValue) == ["manual", "agent"])
  }

  // MARK: Money

  @Test("Money ignores `formatted` and encodes only minor and currency")
  func moneyCoding() throws {
    let json = #"{"minor":-85050,"currency":"LKR","formatted":"−Rs 850.50"}"#
    let money = try JSONDecoder.nett.decode(Money.self, from: Data(json.utf8))
    #expect(money == Money(minor: -85_050, currency: "LKR"))
    #expect(String(decoding: try JSONEncoder.nett.encode(money), as: UTF8.self) == #"{"currency":"LKR","minor":-85050}"#)
  }

  @Test("Money holds the largest safe integer and refuses fractional minor units")
  func moneyLimits() throws {
    let big = try JSONDecoder.nett.decode(Money.self, from: Data(#"{"minor":9007199254740991,"currency":"LKR"}"#.utf8))
    #expect(big.minor == 9_007_199_254_740_991)
    #expect(throws: DecodingError.self) {
      try JSONDecoder.nett.decode(Money.self, from: Data(#"{"minor":12.5,"currency":"LKR"}"#.utf8))
    }
    #expect(throws: DecodingError.self) {
      try JSONDecoder.nett.decode(Money.self, from: Data(#"{"minor":"1250","currency":"LKR"}"#.utf8))
    }
  }

  @Test("Money helpers never produce a negative zero and keep the currency")
  func moneyHelpers() {
    let out = Money(minor: -85_000, currency: "LKR")
    #expect(out.negated == Money(minor: 85_000, currency: "LKR"))
    #expect(out.magnitude == Money(minor: 85_000, currency: "LKR"))
    #expect(Money.zero("USD").negated.minor == 0)
    #expect(out.isNegative && !out.isZero && !out.isPositive)
    #expect(Money.zero("JPY").isZero)
  }
}
