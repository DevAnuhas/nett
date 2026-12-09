import AppKit
import Foundation
import SwiftUI
import Testing

@testable import NettKit

/// One logo resolution for every screen (owner, UI5, 4 Dec 2026): wallets show their provider's
/// logo like banks do; only custom or unknown providers fall back to the monogram.
@MainActor
@Suite("Institutions: logo or monogram, wallets as banks")
struct InstitutionMarkTests {
  /// The asset catalog the app bundles (`copy-logos.ts` keeps it equal to the web's files).
  static let catalog = KitRepo.url("apps/ios/Nett/Resources/Assets.xcassets")

  /// Whether the catalog has an image set for `assetName` ("Institutions/paypal"), as
  /// `UIImage(named:)` would find it in the app.
  static func catalogHas(_ assetName: String) -> Bool {
    FileManager.default.fileExists(atPath: catalog.appendingPathComponent("\(assetName).imageset").path)
  }

  /// core's list, as exported for these tests (`export-institutions.ts`, checked in CI).
  static func institutions() throws -> [InstitutionView] {
    struct Export: Decodable { let institutions: [InstitutionView] }
    return try ModelFixture.decode(Export.self, "institutions").institutions
  }

  // MARK: Resolution (synthetic providers)

  @Test("a provider with a bundled logo shows it, whatever its kind")
  func logoWhenBundled() {
    let bundled: Set = ["Institutions/samplewallet", "Institutions/samplebank"]
    for code in ["samplewallet", "samplebank"] {
      let mark = InstitutionMark.resolve(code: code, name: "Sample Provider", shortCode: "SMPL") { bundled.contains($0) }
      #expect(mark == .logo(assetName: "Institutions/\(code)"))
    }
  }

  @Test("custom, unknown and logo-less providers fall back to the monogram, as on the web")
  func monogramFallback() {
    let none: (String) -> Bool = { _ in false }
    #expect(InstitutionMark.resolve(code: "unknownwallet", name: "Sample Pay", shortCode: "SPY", hasLogo: none) == .monogram("SPY"))
    #expect(InstitutionMark.resolve(code: "unknownwallet", name: "Sample Pay", shortCode: "SPAY", hasLogo: none) == .monogram("SP"))
    #expect(InstitutionMark.resolve(code: nil, name: "My Sample Wallet", shortCode: nil, hasLogo: none) == .monogram("MSW"))
    #expect(InstitutionMark.resolve(code: "", name: "Cash", shortCode: nil) { _ in true } == .monogram("C"))
  }

  /// Owner, 9 Dec 2026: the cash wallet had no icon. It has no provider, so it shows what it is,
  /// as the web's list of places does (a banknote on the plain tile).
  @Test("the cash wallet shows a banknote, not letters")
  func cashGlyph() {
    let none: (String) -> Bool = { _ in false }
    #expect(InstitutionMark.resolve(code: nil, name: "Cash", shortCode: nil, kind: .cash, hasLogo: none) == .symbol("banknote"))
    #expect(InstitutionMark.resolve(code: "", name: "Petty cash", shortCode: nil, kind: .cash, hasLogo: none) == .symbol("banknote"))
  }

  @Test("only cash gets the glyph: a provider's logo wins, and every other kind keeps logo or monogram")
  func glyphOnlyForCash() {
    let bundled: (String) -> Bool = { $0 == "Institutions/samplebank" }
    #expect(
      InstitutionMark.resolve(code: "samplebank", name: "Sample Bank", shortCode: "SMPL", kind: .cash, hasLogo: bundled)
        == .logo(assetName: "Institutions/samplebank"))
    for kind in AccountKind.known where kind != .cash {
      #expect(
        InstitutionMark.resolve(code: nil, name: "My Sample Wallet", shortCode: nil, kind: kind, hasLogo: bundled) == .monogram("MSW"),
        "\(kind)")
    }
    #expect(InstitutionMark.resolve(code: nil, name: "Cash", shortCode: nil, kind: nil, hasLogo: bundled) == .monogram("C"))
  }

  // MARK: The real list and catalog

  @Test("every supported wallet resolves to its bundled logo: PayPal, Genie and FriMi")
  func wallets() throws {
    let wallets = try Self.institutions().filter { $0.kind == .wallet }
    #expect(wallets.map(\.code) == ["genie", "frimi", "paypal"], "a wallet was added or removed: audit it here")
    var marks: [String: InstitutionMark] = [:]
    for wallet in wallets {
      marks[wallet.code] = InstitutionMark.resolve(
        code: wallet.code, name: wallet.name, shortCode: wallet.shortCode, hasLogo: Self.catalogHas)
    }
    #expect(marks["paypal"] == .logo(assetName: "Institutions/paypal"))
    #expect(marks["genie"] == .logo(assetName: "Institutions/genie"))
    #expect(marks["frimi"] == .logo(assetName: "Institutions/frimi"))
  }

  @Test("every provider core gives a logo resolves to it in the app's catalog, banks and wallets alike")
  func everyLogoBundled() throws {
    for institution in try Self.institutions() {
      let mark = InstitutionMark.resolve(
        code: institution.code, name: institution.name, shortCode: institution.shortCode, hasLogo: Self.catalogHas)
      if let logo = institution.logo {
        #expect(mark == .logo(assetName: "Institutions/\(institution.code)"), "\(institution.code)")
        let file = Self.catalog.appendingPathComponent("Institutions/\(institution.code).imageset/\(logo)")
        #expect(FileManager.default.fileExists(atPath: file.path), "\(file.path)")
      } else {
        #expect(mark == .monogram(Monogram.text(name: institution.name, shortCode: institution.shortCode)))
      }
    }
  }

  // MARK: Render checks

  /// A wallet's bundled logo, read from the catalog as the app's `Image(asset)` would draw it.
  static func logoImage(_ code: String) throws -> (Image, CGSize) {
    let set = catalog.appendingPathComponent("Institutions/\(code).imageset")
    let file = try #require(
      try FileManager.default.contentsOfDirectory(atPath: set.path).first { $0.hasSuffix(".png") || $0.hasSuffix(".svg") })
    let image = try #require(NSImage(contentsOf: set.appendingPathComponent(file)), "\(code): unreadable")
    return (Image(nsImage: image), image.size)
  }

  /// The app's colours (`InstitutionTile.Colors.app`, Nett/Components/InstitutionLogo.swift): the
  /// shared catalog's tile rule (D-130), white plate, ink #0E1A14, hairline #D9E2DC.
  static let plate: UInt32 = 0xFFFFFF
  static let ink: UInt32 = 0x0E1A14
  static let border: UInt32 = 0xD9E2DC
  static let colors = InstitutionTile.Colors(plate: Color(rgb: plate), ink: Color(rgb: ink), border: Color(rgb: border))

  /// Behind the tile in each appearance (the palette's card).
  static func page(_ scheme: ColorScheme) -> Color { scheme == .dark ? Color(rgb: 0x0E1512) : Color(rgb: 0xFFFFFF) }

  @Test("PayPal's and Genie's tiles draw their logo on the plate, aspect ratio kept, light and dark", arguments: ["paypal", "genie"])
  func walletTiles(_ code: String) throws {
    let (logo, size) = try Self.logoImage(code)
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.logo(logo), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.size == CGSize(width: 32, height: 32))
      // The logo's own pixels (anything not the white plate or the hairline) span the logo's
      // aspect ratio within the plate's inset.
      let inner = CGRect(x: 32 * 0.12, y: 32 * 0.12, width: 32 * 0.76, height: 32 * 0.76)
      var ink: [CGPoint] = []
      for y in stride(from: inner.minY, to: inner.maxY, by: 0.25) {
        for x in stride(from: inner.minX, to: inner.maxX, by: 0.25) {
          if let color = image.color(atPoint: x, y), !Rendered.close(color, 0xFFFFFF, tolerance: 12) {
            ink.append(CGPoint(x: x, y: y))
          }
        }
      }
      #expect(!ink.isEmpty, "\(code): no logo drawn")
      let width = (ink.map(\.x).max() ?? 0) - (ink.map(\.x).min() ?? 0)
      let height = (ink.map(\.y).max() ?? 0) - (ink.map(\.y).min() ?? 0)
      if size.height > 0, height > 0, abs(size.width / size.height - 1) > 0.2 {
        #expect(abs(width / height - size.width / size.height) < 0.35, "\(code): \(width)×\(height) vs \(size)")
      }
      try RenderArchive.save(
        tile.padding(8).background(Self.page(scheme)),
        name: "wallet-\(code)-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  // MARK: One tile for every mark (owner, 9 Dec 2026)

  /// Logos sat on white plates and monograms on a dark tile; now every mark has the same plate and
  /// hairline in both appearances, and letters and glyphs share one ink.
  @Test("a logo, a monogram and the cash glyph sit on the same white plate inside the same hairline, light and dark")
  func oneTile() throws {
    let (logo, _) = try Self.logoImage("paypal")
    let contents: [(String, InstitutionTile.Content)] = [("logo", .logo(logo)), ("monogram", .monogram("PAB")), ("glyph", .symbol("banknote"))]
    for (name, content) in contents {
      for scheme in [ColorScheme.light, .dark] {
        let image = try Rendered(InstitutionTile(content, colors: Self.colors), scheme: scheme)
        #expect(image.size == CGSize(width: 32, height: 32), "\(name) \(scheme)")
        #expect(image.color(atPoint: 16, 1.5) == Self.plate, "\(name) \(scheme): the plate")
        #expect(image.color(atPoint: 1.5, 16) == Self.plate, "\(name) \(scheme): the plate")
        let edge = try #require(image.color(atPoint: 16, 0.1), "\(name) \(scheme): no hairline")
        #expect(Rendered.close(edge, Self.border, tolerance: 8), "\(name) \(scheme): the hairline is \(hex(edge))")
      }
    }
  }

  @Test("the letters' and glyph's ink passes WCAG AA on the plate")
  func inkContrast() {
    #expect(WCAG.contrast(Self.ink, Self.plate) >= 4.5)
  }

  @Test("the cash glyph is drawn in the ink on the plate, the same size as any tile")
  func cashTile() throws {
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.symbol("banknote"), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.size == CGSize(width: 32, height: 32))
      #expect(image.contains(Self.ink, tolerance: 40), "no glyph")
      #expect(image.color(atPoint: 16, 3) == Self.plate, "the plate behind it")
      try RenderArchive.save(
        tile.padding(8).background(Self.page(scheme)),
        name: "wallet-cash-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  @Test("FriMi's monogram, when it has no logo, is drawn in the ink on the plate")
  func monogramTile() throws {
    let text = Monogram.text(name: "FriMi", shortCode: "FRIMI")
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.monogram(text), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.contains(Self.ink, tolerance: 40), "no letters")
      #expect(image.color(atPoint: 16, 3) == Self.plate, "the plate behind them")
      try RenderArchive.save(
        tile.padding(8).background(Self.page(scheme)),
        name: "wallet-frimi-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  // MARK: Monograms on one line (owner, 9 Dec 2026: "DFCC" drew "DFC" over "C")

  /// The bounds of the ink in `rect`, sampled every quarter point, and the rows that have any. Only
  /// the letters' solid pixels count: their soft edges are lighter, and the hairline (#1E2923) is
  /// further from the ink than the tolerance, so its rounded corners never pass for letters.
  static func inkBounds(_ image: Rendered, in rect: CGRect) -> (box: CGRect, rows: [CGFloat])? {
    var (minX, minY, maxX, maxY) = (CGFloat.infinity, CGFloat.infinity, -CGFloat.infinity, -CGFloat.infinity)
    var rows: [CGFloat] = []
    for y in stride(from: rect.minY, to: rect.maxY, by: 0.25) {
      var inRow = false
      for x in stride(from: rect.minX, to: rect.maxX, by: 0.25) {
        guard let color = image.color(atPoint: x, y), Rendered.close(color, ink, tolerance: 24) else { continue }
        (minX, minY, maxX, maxY) = (min(minX, x), min(minY, y), max(maxX, x), max(maxY, y))
        inRow = true
      }
      if inRow { rows.append(y) }
    }
    guard !rows.isEmpty else { return nil }
    return (CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY), rows)
  }

  /// The same letters at the tile's letter size with all the room they want: one line, whole.
  static func freeLetters(_ text: String) -> some View {
    Text(text)
      .font(.system(size: 32 * InstitutionTile.letterSize(text), weight: .semibold, design: .rounded))
      .foregroundStyle(Color(rgb: ink))
      .fixedSize()
      .padding(8)
      .background(Color(rgb: plate))
  }

  @Test(
    "a 3-letter monogram is drawn on one line inside a 32 pt tile, shrunk rather than wrapped or cut",
    arguments: ["PAB", "MST", "WWM"])
  func singleLine(_ text: String) throws {
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.monogram(text), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.size == CGSize(width: 32, height: 32))
      let letters = try #require(Self.inkBounds(image, in: CGRect(x: 0.5, y: 0.5, width: 31, height: 31)), "\(text): no letters")
      // One line: the rows with ink are one band, no taller than the letters' size (two lines are
      // more than twice that).
      let gaps = zip(letters.rows, letters.rows.dropFirst()).map { $1 - $0 }
      #expect(gaps.allSatisfy { $0 <= 0.5 }, "\(text) \(scheme): the letters are on more than one line")
      #expect(letters.box.height <= 32 * InstitutionTile.letterSize(text), "\(text) \(scheme): \(letters.box.height) pt tall")
      // Inside the plate, clear of the hairline.
      #expect(letters.box.minX >= 2 && letters.box.maxX <= 30, "\(text) \(scheme): \(letters.box) touches the edge")
      #expect(letters.box.minY >= 2 && letters.box.maxY <= 30, "\(text) \(scheme): \(letters.box) touches the edge")
      // Whole: the same shape as the letters drawn with all the room they want (a cut word ends in
      // "…" and is a different shape; a wrapped one is much taller for its width).
      let free = try Rendered(Self.freeLetters(text), scheme: scheme)
      let whole = try #require(
        Self.inkBounds(free, in: CGRect(origin: .zero, size: free.size)), "\(text): no free letters")
      let ratio = (letters.box.width / letters.box.height) / (whole.box.width / whole.box.height)
      #expect(abs(ratio - 1) < 0.15, "\(text) \(scheme): \(letters.box.size) in the tile vs \(whole.box.size) free")
      try RenderArchive.save(
        tile.padding(8).background(Self.page(scheme)),
        name: "monogram-\(text.lowercased())-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  @Test("monogram letters: 0.38 of the tile, three letters at three quarters of that (D-130)")
  func letterSizes() {
    #expect(InstitutionTile.letterSize("DB") == 0.38)
    #expect(abs(InstitutionTile.letterSize("PAB") - 0.285) < 0.0001)
    #expect(InstitutionTile.letterSize("C") == 0.38)
  }
}
