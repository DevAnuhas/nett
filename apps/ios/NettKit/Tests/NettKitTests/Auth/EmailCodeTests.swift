import Foundation
import Testing

@testable import NettKit

@Suite("Auth: the emailed 6-digit code")
struct EmailCodeTests {
  @Test(
    "the field keeps only digits, at most six: typed, pasted with spaces or dashes, or with words around",
    arguments: [
      ("000000", "000000"), ("000 000", "000000"), ("000-000", "000000"), ("000\u{2013}000", "000000"),
      (" 000000\n", "000000"), ("Your code: 000000", "000000"), ("0000000", "000000"), ("00000", "00000"),
      ("abc", ""), ("", ""), ("00a00b00", "000000"),
    ])
  func normalized(raw: String, expected: String) {
    #expect(EmailCode.normalized(raw) == expected)
  }

  @Test("digits from another script's keypad count as the same digits")
  func otherScripts() {
    #expect(EmailCode.normalized("٠١٢٣٤٥") == "012345")  // Arabic-Indic
    #expect(EmailCode.normalized("०१२३४५") == "012345")  // Devanagari
    #expect(EmailCode.normalized("０１２３４５") == "012345")  // full width
  }

  @Test("things that look like numbers but are not decimal digits are dropped")
  func notDigits() {
    #expect(EmailCode.normalized("²³½Ⅻ①") == "")
  }

  @Test("complete means exactly six ASCII digits")
  func complete() {
    #expect(EmailCode.isComplete("000000"))
    #expect(!EmailCode.isComplete("00000"))
    #expect(!EmailCode.isComplete("0000000"))
    #expect(!EmailCode.isComplete("٠٠٠٠٠٠"))
    #expect(!EmailCode.isComplete("00000 "))
  }

  @Test("a code expires 15 minutes after it was sent, not a second before")
  func expiry() {
    let sent = Date(timeIntervalSince1970: 1_796_000_000)
    #expect(!EmailCode.hasExpired(sentAt: sent, now: sent.addingTimeInterval(15 * 60)))
    #expect(EmailCode.hasExpired(sentAt: sent, now: sent.addingTimeInterval(15 * 60 + 1)))
  }
}

@Suite("Auth: the sign-in link's configuration")
struct SignInLinkTests {
  @Test("hosts are lower-cased; the path is kept as given")
  func valid() throws {
    let link = try #require(SignInLink(hosts: ["NettLedger.com", "nett-ledger.vercel.app"], path: "/auth/confirm", type: .email, via: "app"))
    #expect(link.hosts == ["nettledger.com", "nett-ledger.vercel.app"])
    #expect(link.path == "/auth/confirm")
  }

  @Test(
    "a host must be a plain host name",
    arguments: [
      "", "localhost", "https://nettledger.com", "nettledger.com/", "nettledger.com:443", "user@nettledger.com",
      ".nettledger.com", "nettledger..com", "-nettledger.com", "nett_ledger.com", "nettledger.com.", "nétt.com",
    ])
  func badHost(host: String) {
    #expect(SignInLink(hosts: [host], path: "/auth/confirm", type: .email, via: "app") == nil)
    #expect(SignInLink(hosts: ["nettledger.com", host], path: "/auth/confirm", type: .email, via: "app") == nil)
  }

  @Test("via is kept as given and must be a plain lower-case word", arguments: ["", "APP", "a pp", "app=1", "app&x", "ápp", "a-b"])
  func badVia(via: String) throws {
    #expect(try #require(SignInLink(hosts: ["nettledger.com"], path: "/auth/confirm", type: .email, via: "app")).via == "app")
    #expect(SignInLink(hosts: ["nettledger.com"], path: "/auth/confirm", type: .email, via: via) == nil)
  }

  @Test("at least one host")
  func noHosts() {
    #expect(SignInLink(hosts: [], path: "/auth/confirm", type: .email, via: "app") == nil)
  }

  @Test(
    "a path must be a plain absolute path",
    arguments: ["", "/", "auth/confirm", "/auth/confirm?x=1", "/auth/confirm#x", "/auth//confirm", "/auth/../confirm", "/auth/./confirm", "/auth/confirm/", "/auth/con firm", "/auth/%2E%2E"])
  func badPath(path: String) {
    #expect(SignInLink(hosts: ["nettledger.com"], path: path, type: .email, via: "app") == nil)
  }
}
