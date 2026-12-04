import Foundation
import Security
import Testing

@testable import NettKit

@Suite("Auth: PKCE and base64url")
struct PKCETests {
  @Test("RFC 7636 Appendix B: the S256 challenge of the spec's verifier")
  func rfcVector() {
    let pair = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
    #expect(pair.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    #expect(PKCE.method == "s256")
  }

  @Test("a generated verifier is 64 unreserved characters, and the challenge is 43 base64url")
  func generatedShape() throws {
    let pair = try PKCE.generate()
    let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    #expect(pair.verifier.count == 64)
    #expect(pair.verifier.allSatisfy { unreserved.contains($0) })
    #expect(pair.challenge.count == 43)
    #expect(!pair.challenge.contains("="))
    #expect(pair.challenge == PKCE.challenge(for: pair.verifier))
  }

  @Test("verifiers do not repeat")
  func unique() throws {
    var seen = Set<String>()
    for _ in 0..<200 { seen.insert(try PKCE.generate().verifier) }
    #expect(seen.count == 200)
  }

  @Test("bytes that would bias the modulo are thrown away")
  func rejectsBiasedBytes() throws {
    // 198...255 are discarded; 0 → "A", 66 → "A" (66 % 66), 65 → "~".
    var calls = 0
    let verifier = try PKCE.randomVerifier(length: 3) { buffer in
      calls += 1
      for i in buffer.indices { buffer[i] = 255 }
      if calls == 2 {
        buffer[0] = 0
        buffer[1] = 200
        buffer[2] = 66
        buffer[3] = 65
      }
      return errSecSuccess
    }
    #expect(verifier == "AA~")
    #expect(calls == 2)
  }

  @Test("a failing random source is an error, never a weak verifier")
  func randomFailure() {
    #expect(throws: PKCEError.randomUnavailable(errSecAllocate)) {
      try PKCE.randomVerifier { _ in errSecAllocate }
    }
  }

  @Test("the verifier never appears in a description")
  func redacted() throws {
    let pair = try PKCE.generate()
    #expect(!String(describing: pair).contains(pair.verifier))
    #expect(!String(reflecting: pair).contains(pair.verifier))
  }

  @Test(
    "base64url encodes RFC 4648 vectors without padding",
    arguments: [
      ("", ""), ("f", "Zg"), ("fo", "Zm8"), ("foo", "Zm9v"), ("foob", "Zm9vYg"),
      ("fooba", "Zm9vYmE"), ("foobar", "Zm9vYmFy"),
    ])
  func encodes(plain: String, encoded: String) {
    #expect(Base64URL.encode(Data(plain.utf8)) == encoded)
    #expect(Base64URL.decode(encoded) == Data(plain.utf8))
  }

  @Test("base64url uses - and _ where base64 uses + and /")
  func urlAlphabet() {
    #expect(Base64URL.encode(Data([0xFB, 0xFF])) == "-_8")
    #expect(Base64URL.decode("-_8") == Data([0xFB, 0xFF]))
    #expect(Base64URL.encode(Data([0xFF, 0xFE, 0xFD])) == "__79")
  }

  @Test(
    "base64url decoding refuses what is not base64url",
    arguments: ["+_8", "/w", "Zg=", "Zg===", "Z", "Zm 9v", "Zm9v\n", "é"])
  func refuses(input: String) {
    #expect(Base64URL.decode(input) == nil)
  }

  @Test("correct padding is accepted")
  func padded() {
    #expect(Base64URL.decode("Zg==") == Data("f".utf8))
    #expect(Base64URL.decode("Zm8=") == Data("fo".utf8))
  }
}
