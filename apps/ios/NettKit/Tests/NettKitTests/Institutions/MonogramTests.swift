import Testing
@testable import NettKit

/// The rule the web's `monogram()` must also follow (proposed, 9 Dec 2026): at most 3 letters, so a
/// tile never wraps ("DFCC" drew "DFC" over "C").
@Suite("Institutions: monogram tiles, at most 3 letters")
struct MonogramTests {
  @Test("a short code of up to 3 letters is used as is", arguments: [("BOC", "Bank of Ceylon"), ("HNB", "Hatton National Bank"), ("DB", "Deutsche Bank")])
  func shortCode(_ code: String, _ name: String) {
    #expect(Monogram.text(name: name, shortCode: code) == code)
  }

  @Test("a longer short code gives the name's initials, minor words skipped, at most 3")
  func initials() {
    #expect(Monogram.text(name: "Amana Bank", shortCode: "AMANA") == "AB")
    #expect(Monogram.text(name: "Bank of China", shortCode: "BOCHINA") == "BC")
    #expect(Monogram.text(name: "Pan Asia Bank", shortCode: "PABC") == "PAB")
    #expect(Monogram.text(name: "Sanasa Development Bank of the People and Co", shortCode: "SANASADEV") == "SDB")
  }

  /// The owner's report: a 4-letter short code used to be drawn whole and wrapped in the tile.
  @Test("a 4-letter short code is no longer drawn whole: DFCC Bank is DB")
  func fourLetters() {
    #expect(Monogram.text(name: "DFCC Bank", shortCode: "DFCC") == "DB")
  }

  @Test("one initial falls back to the short code's first two letters")
  func oneWord() {
    #expect(Monogram.text(name: "Cargills", shortCode: "CARGILLS") == "CA")
    #expect(Monogram.text(name: "FriMi", shortCode: "FRIMI") == "FR")
  }

  @Test("places without a short code use their name, at most 3 initials")
  func noShortCode() {
    #expect(Monogram.text(name: "Cash wallet", shortCode: nil) == "CW")
    #expect(Monogram.text(name: "My Sample Travel Wallet", shortCode: nil) == "MST")
    #expect(Monogram.text(name: "Ama", shortCode: nil) == "A")
    #expect(Monogram.text(name: "", shortCode: nil) == "?")
  }

  @Test("every institution's and any place's monogram has at most 3 letters")
  func neverLonger() {
    for institution in SampleData.institutions {
      let text = Monogram.text(name: institution.name, shortCode: institution.shortCode)
      #expect(!text.isEmpty && text.count <= Monogram.maxLength, "\(institution.code): \(text)")
    }
    for name in ["A B C D E F", "Sample Owner's Very Long Travel Wallet", "x"] {
      #expect(Monogram.text(name: name, shortCode: nil).count <= Monogram.maxLength, "\(name)")
    }
  }
}
