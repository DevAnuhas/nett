import Testing

/// Owner, 9 Dec 2026: "maintain the consistency in UI". Home's cards were the system's neutral grey
/// beside Questions' palette cards, and some screens sat on the system's black page: each list set
/// (or forgot) its own page and row colours. Every list and form in the app is now `PaletteList` /
/// `PaletteForm`, which set both in one place.
@Suite("Design: every list and form is on the palette")
struct PaletteListScanTests {
  static let container = "Nett/Components/PaletteList.swift"

  @Test("no screen builds a bare List or Form")
  func noBareLists() throws {
    for file in try SwiftSource.files(in: ["Nett"]) where file.path != Self.container {
      let bare = file.matches(#"(?<![A-Za-z0-9_.])(List|Form)(?=\s*[\(\{])"#)
      #expect(bare.isEmpty, "\(file.path): line \(bare.map { file.line(at: $0.lowerBound) })")
    }
  }

  @Test("the containers put the page behind and the card under every row, once")
  func containers() throws {
    let source = try #require(try SwiftSource.files(in: ["Nett/Components"]).first { $0.path == Self.container })
    #expect(source.matches(#"\.listRowBackground\(Color\.palette\.card\)"#).count == 1)
    #expect(source.matches(#"scrollContentBackground\(\.hidden\)"#).count == 1)
    #expect(source.matches(#"\.background\(Color\.palette\.page\)"#).count == 1)
    #expect(source.matches(#"struct PaletteList<"#).count == 1)
    #expect(source.matches(#"struct PaletteForm<"#).count == 1)
  }

  @Test("no screen repeats the containers' colours on its own rows or page")
  func notRepeated() throws {
    for file in try SwiftSource.files(in: ["Nett"]) where file.path != Self.container {
      #expect(file.matches(#"\.listRowBackground\(Color\.palette\.card\)"#).isEmpty, "\(file.path)")
    }
  }
}
