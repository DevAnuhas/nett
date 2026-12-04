import Foundation
import Testing

@testable import NettKit

/// The exported corpus: every Shortcut corpus text with core's decision and step matches.
struct SMSCorpus: Decodable {
  struct Entry: Decodable {
    let source: String
    let text: String
    let decision: SMSDecision
    let matches: SMSMatches
  }

  let manifestVersion: Int
  let entries: [Entry]

  static func load() throws -> SMSCorpus {
    try JSONDecoder().decode(SMSCorpus.self, from: try KitRepo.fixture("sms/corpus.json"))
  }
}

@Suite("SMS: the on-device filter")
struct SMSFilterTests {
  @Test("every corpus text gets core's decision, step by step")
  func corpusParity() throws {
    let corpus = try SMSCorpus.load()
    var problems: [String] = []
    for entry in corpus.entries {
      let matches = SMSFilter.matches(entry.text)
      if matches != entry.matches || matches.decision != entry.decision {
        problems.append("\(entry.source): Swift \(matches) vs TS \(entry.matches) → \(entry.decision.rawValue)")
      }
    }
    #expect(problems.isEmpty, "\(problems.count) differ:\n\(problems.prefix(20).joined(separator: "\n"))")
  }

  @Test("the corpus is the real one: hundreds of texts, every decision represented")
  func corpusSize() throws {
    let corpus = try SMSCorpus.load()
    let decisions = Dictionary(grouping: corpus.entries, by: \.decision).mapValues(\.count)
    #expect(corpus.entries.count > 500)
    #expect((decisions[.send] ?? 0) > 400)
    #expect((decisions[.stopOTP] ?? 0) >= 25)
    #expect((decisions[.stopNotAlert] ?? 0) >= 15)
    #expect(Set(corpus.entries.map(\.text)).count == corpus.entries.count)
  }

  @Test("the generated patterns equal shortcut/manifest.json, read from the repo now")
  func manifestSync() throws {
    let manifest = try #require(
      try JSONSerialization.jsonObject(with: try KitRepo.data("shortcut/manifest.json")) as? [String: Any])
    let patterns = try #require(manifest["patterns"] as? [String: String])
    let generated: [String: String] = [
      "invisible": SMSPatterns.invisible, "footer": SMSPatterns.footer, "otp": SMSPatterns.otp,
      "moneyAlert": SMSPatterns.moneyAlert, "codeLeft": SMSPatterns.codeLeft, "alert": SMSPatterns.alert,
    ]
    #expect(Set(patterns.keys) == Set(generated.keys), "the manifest has a pattern the app does not run")
    for (key, value) in generated {
      #expect(patterns[key] == value, "\(key) differs: run bun apps/ios/scripts/export-fixtures.ts")
    }
  }

  @Test("the test alert and its marker are core's")
  func testAlertConstants() {
    #expect(SMSPatterns.testMarker == "NETT-TEST")
    #expect(SMSPatterns.testAlert.contains(SMSPatterns.testMarker))
    #expect(SMSFilter.decide(SMSPatterns.testAlert) == .send)
  }

  @Test("every pattern compiles in ICU with its inline (?i) flag")
  func compiles() {
    let compiled = SMSFilter.Compiled.shared
    #expect(compiled.alert.expression.pattern.hasPrefix("(?i)"))
    #expect(compiled.invisible.expression.options.isEmpty)
    #expect(compiled.otp.matches("YOUR otp IS 000000"))
  }

  @Test(
    "ICU reads the invisible pattern's \\u escapes: these characters go",
    arguments: [0x200B, 0x200C, 0x200D, 0x2060, 0xFEFF, 0x00AD] as [UInt32])
  func invisibleRemoved(scalar: UInt32) throws {
    let character = String(try #require(Unicode.Scalar(scalar)))
    let text = "O\(character)T\(character)P"
    #expect(SMSFilter.Compiled.shared.invisible.replacingAll(in: text, with: "") == "OTP")
  }

  @Test("characters outside the invisible set stay", arguments: [0x200A, 0x200E, 0x2061, 0x00A0, 0x0041] as [UInt32])
  func visibleKept(scalar: UInt32) throws {
    let character = String(try #require(Unicode.Scalar(scalar)))
    #expect(SMSFilter.Compiled.shared.invisible.replacingAll(in: character, with: "") == character)
  }

  @Test(
    "hand-picked texts (the Mac's v3 verification set and the review's finds)",
    arguments: [
      // One-time codes, however they are dressed up.
      ("000000 is the OTP for LKR 5,000.00 txn from your card ending 1234", SMSDecision.stopOTP),
      ("OTP for your purchase of LKR 5,000.00 at SAMPLE STORE with card ending 1234 : 000000", .stopOTP),
      ("Your O\u{200B}TP for LKR 5,000.00 from your card ending 1234 is 000000", .stopOTP),
      ("Your O\u{00AD}T\u{00AD}P for LKR 5,000.00 from your card ending 1234 is 000000", .stopOTP),
      ("\u{FF2F}\u{FF34}\u{FF30} 000000 for LKR 5,000.00 txn from your card ending 1234", .stopOTP),
      ("LKR 4,000.00 debited from AC **0001. Your OTP is 000000. Do not share OTP", .stopOTP),
      ("Enter 000000 to approve the payment of LKR 5,000.00 at SAMPLE STORE.", .stopOTP),
      // Bank alerts, footer and all.
      (
        "Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.",
        .send
      ),
      ("LKR 2,000.00 debited from AC **0001 via POS at SAMPLE CAFE 4000\n01/12/2026 09:05:00\nGet protected -Do not Share OTP", .send),
      ("Rs. 500.00 debited from A/C xx0001 via POS at SAMPLE CAFE 4000\n01/12/2026 9:05", .send),
      (
        "Dear Cardholder, Purchase at SAMPLE CAF\u{00C9} \u{2615}\u{FE0F} COLOMBO for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.",
        .send
      ),
      // Everything else stays on the phone.
      ("I took 5000 from your card ending 1234 lol", .stopNotAlert),
      ("Hey, are we still on for lunch at 1?", .stopNotAlert),
      ("the card ending 1234 has been cancelled", .stopNotAlert),
      ("SAMPLE TELCO: Get 10GB data for LKR 499 this weekend only. Dial #123# to activate.", .stopNotAlert),
      ("", .stopNotAlert),
      ("   \n  ", .stopNotAlert),
      ("$1 \\1 $0 debited", .stopNotAlert),
    ])
  func handPicked(text: String, expected: SMSDecision) {
    #expect(SMSFilter.decide(text) == expected)
  }

  @Test("a money alert's footer alone does not make it an OTP; anything code-like left does")
  func footerException() {
    let debit = "LKR 2,000.00 debited from AC **0001 for Fund Transfer to SAMPLE PERSON\n01/12/2026 09:05:00\nGet protected -Do not Share OTP"
    let matches = SMSFilter.matches(debit)
    #expect(matches.otp && matches.money && !matches.codeLeft && matches.alert)
    #expect(matches.decision == .send)
    #expect(SMSFilter.decide(debit + " Your login code is 000000") == .stopOTP)
  }

  @Test("the decision table is core's `decide`")
  func decisionTable() {
    func d(_ otp: Bool, _ money: Bool, _ codeLeft: Bool, _ alert: Bool) -> SMSDecision {
      SMSMatches(otp: otp, money: money, codeLeft: codeLeft, alert: alert).decision
    }
    #expect(d(false, false, false, true) == .send)
    #expect(d(false, false, false, false) == .stopNotAlert)
    #expect(d(true, false, false, true) == .stopOTP)
    #expect(d(true, true, true, true) == .stopOTP)
    #expect(d(true, true, false, true) == .send)
    #expect(d(true, true, false, false) == .stopNotAlert)
    #expect(SMSDecision.stopOTP.rawValue == "stop_otp")
    #expect(SMSDecision.stopNotAlert.rawValue == "stop_not_alert")
  }

  @Test("long texts are decided quickly enough for an App Intent")
  func longText() {
    let text = String(repeating: "Purchase at SAMPLE for LKR 1 on ", count: 200)
    let started = ContinuousClock.now
    _ = SMSFilter.decide(text)
    #expect(ContinuousClock.now - started < .seconds(2))
  }
}
