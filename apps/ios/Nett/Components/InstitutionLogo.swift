import NettKit
import SwiftUI

/// A bank's or wallet's logo from the bundled `Institutions/<code>` images (copied from the web by
/// `apps/ios/scripts/copy-logos.ts`), or a monogram tile when there is none, as on the web. Every
/// screen draws a provider through this one view, and NettKit's `InstitutionMark` decides which
/// (owner, UI5: wallets such as PayPal show their logo exactly as banks do; only custom or unknown
/// providers fall back).
struct InstitutionLogo: View {
  let code: String?
  /// Full name: the monogram's source.
  let name: String
  /// The institution's short code ("BOC"), when known: the monogram uses it like the web.
  let shortCode: String?
  /// The place's kind, where the caller has a place (not a provider being picked): the cash wallet
  /// shows a banknote.
  let kind: AccountKind?

  init(code: String?, name: String, shortCode: String? = nil, kind: AccountKind? = nil) {
    self.code = code
    self.name = name
    self.shortCode = shortCode
    self.kind = kind
  }

  var body: some View {
    let mark = InstitutionMark.resolve(code: code, name: name, shortCode: shortCode, kind: kind) { UIImage(named: $0) != nil }
    switch mark {
    case .logo(let assetName):
      InstitutionTile(.logo(Image(assetName)), colors: .app)
    case .monogram(let text):
      InstitutionTile(.monogram(text), colors: .app)
    case .symbol(let name):
      InstitutionTile(.symbol(name), colors: .app)
    }
  }
}

extension InstitutionTile.Colors {
  /// Logos sit on a white plate in both appearances: they are drawn for a white background (the
  /// plate is the tile, not text on the accent).
  static let app = InstitutionTile.Colors(
    plate: Color.white, monogramFill: Color.palette.raised, monogramText: Color.palette.textPrimary,
    border: Color.palette.border)
}

#Preview {
  HStack {
    InstitutionLogo(code: "combank", name: "Commercial Bank of Ceylon")
    InstitutionLogo(code: "paypal", name: "PayPal", shortCode: "PAYPAL")
    InstitutionLogo(code: "genie", name: "Dialog Genie", shortCode: "GENIE")
    InstitutionLogo(code: "frimi", name: "FriMi", shortCode: "FRIMI")
    InstitutionLogo(code: "amana", name: "Amana Bank")
    InstitutionLogo(code: nil, name: "Cash", kind: .cash)
    InstitutionLogo(code: nil, name: "My Sample Wallet", kind: .wallet)
  }
  .padding()
}
