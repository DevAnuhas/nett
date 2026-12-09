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
    #expect(InstitutionMark.resolve(code: "unknownwallet", name: "Sample Pay", shortCode: "SPAY", hasLogo: none) == .monogram("SPAY"))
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

  static let colors = InstitutionTile.Colors(
    plate: Color(rgb: 0xFFFFFF), monogramFill: Color(rgb: 0x141D19), monogramText: Color(rgb: 0xE8EFEA),
    border: Color(rgb: 0x1E2923))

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
        tile.padding(8).background(scheme == .dark ? Color(rgb: 0x0E1512) : Color(rgb: 0xFFFFFF)),
        name: "wallet-\(code)-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  @Test("the cash glyph is drawn in the tile's text colour on the plain tile, the same size as any tile")
  func cashTile() throws {
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.symbol("banknote"), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.size == CGSize(width: 32, height: 32))
      #expect(image.contains(0xE8EFEA, tolerance: 40), "no glyph")
      #expect(image.color(atPoint: 16, 3) == 0x141D19, "the plain tile behind it")
      #expect(!image.contains(0xFFFFFF, tolerance: 4), "a logo plate where there is no logo")
      try RenderArchive.save(
        tile.padding(8).background(scheme == .dark ? Color(rgb: 0x0E1512) : Color(rgb: 0xFFFFFF)),
        name: "wallet-cash-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }

  @Test("FriMi, with no logo, draws its monogram on the plain tile")
  func monogramTile() throws {
    let text = Monogram.text(name: "FriMi", shortCode: "FRIMI")
    for scheme in [ColorScheme.light, .dark] {
      let tile = InstitutionTile(.monogram(text), colors: Self.colors)
      let image = try Rendered(tile, scheme: scheme)
      #expect(image.contains(0xE8EFEA, tolerance: 40), "no letters")
      #expect(!image.contains(0xFFFFFF, tolerance: 4), "a logo plate where there is no logo")
      try RenderArchive.save(
        tile.padding(8).background(scheme == .dark ? Color(rgb: 0x0E1512) : Color(rgb: 0xFFFFFF)),
        name: "wallet-frimi-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
    }
  }
}
