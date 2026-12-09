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
  /// Letters on a plain tile ("BOC", "FRIMI" → "FR").
  case monogram(String)
  /// An SF Symbol on the plain tile, for a place that is not a provider's (the cash wallet).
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

/// A bank's or wallet's mark on one rounded tile, as on the web: the logo on a plate (logos are
/// drawn for white, so the plate is white in dark mode too), its aspect ratio kept, or the
/// monogram. Decorative: rows say the name beside it, so VoiceOver skips the tile.
public struct InstitutionTile: View {
  public struct Colors: Sendable {
    /// Behind a logo.
    public let plate: Color
    /// The monogram's tile and its letters.
    public let monogramFill: Color
    public let monogramText: Color
    /// The hairline around either.
    public let border: Color

    public init(plate: Color, monogramFill: Color, monogramText: Color, border: Color) {
      self.plate = plate
      self.monogramFill = monogramFill
      self.monogramText = monogramText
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
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(colors.plate, in: .rect(cornerRadius: size * Self.cornerRadius))
      case .monogram(let text):
        plain(Text(text).font(.system(size: size * 0.38, weight: .semibold, design: .rounded)))
      case .symbol(let name):
        plain(Image(systemName: name).font(.system(size: size * Self.symbolSize, weight: .medium)))
      }
    }
    .frame(width: size, height: size)
    .overlay(RoundedRectangle(cornerRadius: size * Self.cornerRadius).strokeBorder(colors.border, lineWidth: 0.5))
    .accessibilityHidden(true)
  }

  /// Letters or a glyph in the text colour on the plain tile.
  private func plain(_ mark: some View) -> some View {
    mark
      .foregroundStyle(colors.monogramText)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(colors.monogramFill, in: .rect(cornerRadius: size * Self.cornerRadius))
  }

  /// A glyph's point size, as a share of the tile (the web: a 20 px icon on a 40 px tile).
  static let symbolSize: CGFloat = 0.5
  /// The plate's margin around a logo, as a share of the tile.
  static let logoInset: CGFloat = 0.12
  static let cornerRadius: CGFloat = 0.22
}
