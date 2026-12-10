import SwiftUI

/// What a bank's or wallet's tile shows, decided in one place for every screen (owner, UI5, 4 Dec
/// 2026: wallets show their provider's logo like banks do). A place whose provider has a bundled
/// logo shows it, wallets (PayPal, Dialog Genie) exactly as banks; a custom or unknown provider, or
/// one with no logo yet, shows its monogram (as on the web). The cash wallet has no provider at all:
/// it shows a banknote, as the web's list of places does (owner, 9 Dec 2026: it had no icon).
///
/// Logos are the web's files, copied into the app's asset catalog as `Institutions/<code>` by
/// `apps/ios/scripts/copy-logos.ts` (CI checks the copy): bundled, never fetched.
public enum InstitutionMark: Equatable, Sendable {
  /// The provider's logo, by its asset name.
  case logo(assetName: String)
  /// Letters on the tile, at most 3 (`Monogram`: "BOC", "FRIMI" → "FR").
  case monogram(String)
  /// An SF Symbol on the tile, for a place that is not a provider's (the cash wallet).
  case symbol(String)

  /// The cash wallet's glyph (the web draws lucide's Banknote).
  public static let cashSymbol = "banknote"

  /// The mark for a place: its provider's logo when `hasLogo(code)`; else a banknote for cash
  /// (`kind`, when the caller knows it); else the monogram of its name.
  /// `hasLogo` asks the bundle (the app: whether `UIImage(named:)` finds the asset).
  public static func resolve(
    code: String?, name: String, shortCode: String?, kind: AccountKind? = nil, hasLogo: (_ assetName: String) -> Bool
  ) -> InstitutionMark {
    if let code, !code.isEmpty {
      let asset = assetName(for: code)
      if hasLogo(asset) { return .logo(assetName: asset) }
    }
    if kind == .cash { return .symbol(cashSymbol) }
    return .monogram(Monogram.text(name: name, shortCode: shortCode))
  }

  /// The asset catalog name of a provider's logo.
  public static func assetName(for code: String) -> String { "Institutions/\(code)" }
}

/// A bank's or wallet's mark on one rounded tile, the same tile for every mark in both appearances
/// (owner, 9 Dec 2026: logos sat on white plates and monograms on a dark tile): a plate with a
/// hairline, and on it the logo (its aspect ratio kept), the monogram's letters or the glyph, both
/// in one fixed ink. Logos are drawn for white, so the app's plate is white in dark mode too; the
/// colours are the caller's (`InstitutionTile.Colors.app` in the app), in one place, because the web
/// owner is still defining one rule for the whole catalog. Decorative: rows say the name beside it,
/// so VoiceOver skips the tile.
public struct InstitutionTile: View {
  public struct Colors: Sendable {
    /// Under every mark: a logo, letters or a glyph.
    public let plate: Color
    /// The monogram's letters and the glyph.
    public let ink: Color
    /// The hairline around the plate.
    public let border: Color

    public init(plate: Color, ink: Color, border: Color) {
      self.plate = plate
      self.ink = ink
      self.border = border
    }
  }

  /// What the tile draws: a logo's image, monogram letters, or an SF Symbol.
  public enum Content {
    case logo(Image)
    case monogram(String)
    case symbol(String)
  }

  let content: Content
  let colors: Colors
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 32

  public init(_ content: Content, colors: Colors) {
    self.content = content
    self.colors = colors
  }

  public var body: some View {
    Group {
      switch content {
      case .logo(let image):
        image
          .resizable()
          .scaledToFit()
          .padding(size * Self.logoInset)
      case .monogram(let text):
        // One line, whatever the letters: shrunk to fit the plate rather than wrapped or cut.
        Text(text)
          .font(.system(size: size * Self.letterSize(text), weight: .semibold, design: .rounded))
          .lineLimit(1)
          .minimumScaleFactor(Self.minimumLetterScale)
          .foregroundStyle(colors.ink)
          .padding(.horizontal, size * Self.letterInset)
      case .symbol(let name):
        Image(systemName: name)
          .font(.system(size: size * Self.symbolSize, weight: .medium))
          .foregroundStyle(colors.ink)
      }
    }
    .frame(width: size, height: size)
    .background(colors.plate, in: .rect(cornerRadius: size * Self.cornerRadius))
    .overlay(RoundedRectangle(cornerRadius: size * Self.cornerRadius).strokeBorder(colors.border, lineWidth: 0.5))
    .accessibilityHidden(true)
  }

  /// The letters' point size, as a share of the tile: 0.38, and three letters at three quarters of
  /// that (the catalog's tile rule, D-130), so "PAB" sits like "BOC" instead of filling the plate.
  static func letterSize(_ text: String) -> CGFloat {
    text.count >= 3 ? baseLetterSize * threeLetterScale : baseLetterSize
  }

  static let baseLetterSize: CGFloat = 0.38
  static let threeLetterScale: CGFloat = 0.75
  /// The smallest the letters shrink to. The tile and its letters scale together with the text
  /// size, so the shrink depends on the letters only: three wide ones ("WWM") need about 0.8.
  static let minimumLetterScale: CGFloat = 0.5
  /// The margin either side of the letters, as a share of the tile, so they never touch the hairline.
  static let letterInset: CGFloat = 0.1
  /// A glyph's point size, as a share of the tile (the web: a 20 px icon on a 40 px tile).
  static let symbolSize: CGFloat = 0.5
  /// The plate's margin around a logo, as a share of the tile.
  static let logoInset: CGFloat = 0.12
  static let cornerRadius: CGFloat = 0.22
}
