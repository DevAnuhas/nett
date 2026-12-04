import Testing
@testable import NettKit

@Suite("Institutions: monogram tiles match the web")
struct MonogramTests {
  @Test("a short code of up to 4 letters is used as is", arguments: [("BOC", "Bank of Ceylon"), ("HNB", "Hatton National Bank"), ("NDB", "National Development Bank")])
  func shortCode(_ code: String, _ name: String) {
    #expect(Monogram.text(name: name, shortCode: code) == code)
  }

  @Test("a longer short code gives the name's initials, minor words skipped, at most 4")
  func initials() {
    #expect(Monogram.text(name: "Amana Bank", shortCode: "AMANA") == "AB")
    #expect(Monogram.text(name: "Bank of China", shortCode: "BOCHINA") == "BC")
    #expect(Monogram.text(name: "Sanasa Development Bank of the People and Co", shortCode: "SANASADEV") == "SDBP")
  }

  @Test("one initial falls back to the short code's first two letters")
  func oneWord() {
    #expect(Monogram.text(name: "Cargills", shortCode: "CARGILLS") == "CA")
  }

  @Test("places without a short code use their name")
  func noShortCode() {
    #expect(Monogram.text(name: "Cash wallet", shortCode: nil) == "CW")
    #expect(Monogram.text(name: "Ama", shortCode: nil) == "A")
    #expect(Monogram.text(name: "", shortCode: nil) == "?")
  }
}
