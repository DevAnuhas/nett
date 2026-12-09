import Foundation
import Testing
@testable import NettKit

/// The web's `lib/institutions/filter.test.ts`, case for case, plus the full list.
@Suite("Accounts: bank and wallet picker search (D-050)")
struct InstitutionSearchTests {
  private func option(_ code: String, _ name: String, _ shortCode: String, _ aliases: [String] = []) -> InstitutionView {
    InstitutionView(code: code, name: name, shortCode: shortCode, kind: .bank, aliases: aliases, logo: nil)
  }

  private var banks: [InstitutionView] {
    [
      option("boc", "Bank of Ceylon", "BOC", ["ceylon"]),
      option("bochina", "Bank of China", "BOCHINA", ["china"]),
      option("combank", "Commercial Bank of Ceylon", "COMBANK", ["commercial", "comb"]),
      option("hnb", "Hatton National Bank", "HNB", ["hatton"]),
      option("nsb", "National Savings Bank", "NSB"),
      option("peoples", "People's Bank", "PEOPLES", ["people", "peoples"]),
      option("sampath", "Sampath Bank", "SAMPATH"),
      option("smib", "State Mortgage & Investment Bank", "SMIB", ["state mortgage and investment bank"]),
    ]
  }

  private func codes(_ query: String) -> [String] {
    InstitutionSearch.filter(banks, query: query).map(\.code)
  }

  @Test("lists everything, in order, for an empty or blank query")
  func empty() {
    #expect(codes("") == banks.map(\.code))
    #expect(codes("   ") == banks.map(\.code))
  }

  @Test("matches the start of any word of the name, the short code or an alias, any case")
  func wordStarts() {
    #expect(codes("samp") == ["sampath"])
    #expect(codes("HATTON") == ["hnb"])
    #expect(codes("hnb") == ["hnb"])
    #expect(codes("comm") == ["combank"])
  }

  @Test("needs every word typed: \"bank cey\" is the two Ceylon banks")
  func everyWord() {
    #expect(codes("bank cey") == ["boc", "combank"])
    #expect(codes("ceylon commercial") == ["combank"])
  }

  @Test("puts an exact short code first, then names that start with what was typed")
  func ranking() {
    #expect(codes("boc") == ["boc", "bochina"])
    #expect(codes("bank of") == ["boc", "bochina", "combank"])
    #expect(codes("national") == ["nsb", "hnb"])
  }

  @Test("ignores apostrophes, ampersands and accents")
  func folding() {
    #expect(codes("peoples") == ["peoples"])
    #expect(codes("people's") == ["peoples"])
    #expect(codes("people\u{2019}s") == ["peoples"])
    #expect(codes("mortgage & investment") == ["smib"])
    #expect(codes("mortgage and") == ["smib"])
    #expect(InstitutionSearch.filter([option("cafe", "Café Bank", "CAFE")], query: "cafe").map(\.code) == ["cafe"])
    #expect(InstitutionSearch.filter([option("cafe", "Cafe Bank", "CAFE")], query: "café").map(\.code) == ["cafe"])
  }

  @Test("finds nothing for a word in no name")
  func nothing() {
    #expect(codes("zzz").isEmpty)
    #expect(codes("ank").isEmpty)
  }

  @Test("words split at anything that is not a letter or digit")
  func words() {
    #expect(InstitutionSearch.words("  HDFC-Bank (Sri Lanka) ") == ["hdfc", "bank", "sri", "lanka"])
    #expect(InstitutionSearch.words("A&B") == ["a", "and", "b"])
    #expect(InstitutionSearch.words("") == [])
  }

  @Test("over the real list: short codes, aliases and wallets")
  func realList() {
    let all = SampleData.institutions
    let banks = all.filter { $0.kind == .bank }
    #expect(InstitutionSearch.filter(banks, query: "comb").first?.code == "combank")
    #expect(InstitutionSearch.filter(banks, query: "rdb").map(\.code) == ["psb"])
    #expect(InstitutionSearch.filter(banks, query: "stanchart").map(\.code) == ["scb"])
    #expect(InstitutionSearch.filter(banks, query: "ntb").map(\.code) == ["ntb"])
    let wallets = all.filter { $0.kind == .wallet }
    #expect(InstitutionSearch.filter(wallets, query: "dialog").map(\.code) == ["genie"])
    #expect(InstitutionSearch.filter(wallets, query: "nations").map(\.code) == ["frimi"])
    // Card networks (D-130) come last and are in neither picker's list.
    #expect(all.filter { $0.kind == .card }.map(\.code) == ["amex", "mastercard", "unionpay", "visa"])
    #expect(InstitutionSearch.filter(banks, query: "union").map(\.code) == ["unionb"])
  }

  @Test("a card network decodes as a card, and the bank and wallet pickers never offer it")
  func cardNetworks() throws {
    let row = try JSONDecoder().decode(
      InstitutionView.self,
      from: Data(#"{"code":"visa","name":"Visa","shortCode":"VISA","kind":"card","aliases":[],"logo":"visa.png","support":"manual"}"#.utf8))
    #expect(row.kind == .card)
    #expect(InstitutionKind(rawValue: "card") == .card)
    #expect(InstitutionKind.card.rawValue == "card")
    // A kind this build doesn't know still decodes, as unknown, and no picker offers it.
    let later = try JSONDecoder().decode(
      InstitutionView.self,
      from: Data(#"{"code":"x","name":"X","shortCode":"X","kind":"broker","aliases":[],"logo":null,"support":"manual"}"#.utf8))
    #expect(later.kind == .unknown("broker"))
    for kind in AddAccountForm.Kind.allCases {
      #expect(kind.institutionKind != .card, "\(kind)")
    }
  }

  /// Owner, 9 Dec 2026: rows read "AMANA · Manual" and "COMBANK · SMS + statements". Catalog codes
  /// are not for people, and every bank, card and wallet now gets the same features, so no screen
  /// shows a support level. The short code still feeds the monogram and the search (above).
  @Test("no screen shows a support level, and the picker's rows show the name, never the short code")
  func rowsShowTheNameOnly() throws {
    for file in try SwiftSource.files(in: ["Nett"]) {
      let reads = file.matches(#"\.support\b|\bInstitutionSupport\b"#)
      #expect(reads.isEmpty, "\(file.path): line \(reads.map { file.line(at: $0.lowerBound) }) shows a support level")
    }
    let sheet = try #require(
      try SwiftSource.files(in: ["Nett/Features/Accounts"]).first { $0.path.hasSuffix("/AddAccountSheet.swift") })
    let picker = try #require(sheet.structs.first { $0.name == "InstitutionPicker" }, "InstitutionPicker is gone")
    let logos = sheet.spans(of: #"(?<![A-Za-z0-9_.])InstitutionLogo(?=\s*\()"#)
    for code in sheet.matches(#"\bshortCode\b"#) where picker.span.contains(code.lowerBound) {
      #expect(
        logos.contains { $0.contains(code.lowerBound) },
        "AddAccountSheet.swift:\(sheet.line(at: code.lowerBound)): the picker shows a short code outside the logo's monogram")
    }
    #expect(sheet.text(picker.span).contains(".accessibilityLabel(institution.name)"), "VoiceOver reads the name only")
  }

  @Test("InstitutionView decodes with or without the retired support field")
  func supportRetired() throws {
    let base = #"{"code":"samplebank","name":"Sample Bank","shortCode":"SMPL","kind":"bank","aliases":["sample"],"logo":null"#
    let withSupport = try JSONDecoder.nett.decode(InstitutionView.self, from: Data((base + #","support":"sms_and_statements"}"#).utf8))
    let without = try JSONDecoder.nett.decode(InstitutionView.self, from: Data((base + "}").utf8))
    let unknown = try JSONDecoder.nett.decode(InstitutionView.self, from: Data((base + #","support":"everything"}"#).utf8))
    for decoded in [withSupport, without, unknown] {
      #expect(decoded.code == "samplebank" && decoded.name == "Sample Bank" && decoded.aliases == ["sample"])
    }
    #expect(without.support == nil)
    #expect(InstitutionSearch.filter([withSupport, without], query: "smpl").count == 2)
  }

  @Test("the picker's words for banks and wallets")
  func copy() {
    #expect(InstitutionSearch.copy(.bank).label == "Bank")
    #expect(InstitutionSearch.copy(.bank).search == "Search banks")
    #expect(InstitutionSearch.copy(.bank).choose == "Choose a bank")
    #expect(InstitutionSearch.copy(.bank).none("zzz") == "No bank matches “zzz”.")
    #expect(InstitutionSearch.copy(.wallet).search == "Search wallets")
    #expect(InstitutionSearch.copy(.wallet).none("x") == "No wallet matches “x”.")
  }
}
