import NettKit
import SwiftUI

/// A bank's or wallet's logo from the bundled `Institutions/<code>` images (copied from the web by
/// `apps/ios/scripts/copy-logos.ts`), or a monogram tile when there is none, as on the web.
struct InstitutionLogo: View {
  let code: String?
  /// Full name: the monogram's source and the accessibility label.
  let name: String
  /// The institution's short code ("BOC"), when known: the monogram uses it like the web.
  let shortCode: String?
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 32

  init(code: String?, name: String, shortCode: String? = nil) {
    self.code = code
    self.name = name
    self.shortCode = shortCode
  }

  var body: some View {
    Group {
      if let code, UIImage(named: "Institutions/\(code)") != nil {
        Image("Institutions/\(code)")
          .resizable()
          .scaledToFit()
          .padding(size * 0.12)
          .background(Color.white, in: .rect(cornerRadius: size * 0.22))
      } else {
        Text(Monogram.text(name: name, shortCode: shortCode))
          .font(.system(size: size * 0.38, weight: .semibold, design: .rounded))
          .foregroundStyle(Color.palette.textPrimary)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(Color.palette.raised, in: .rect(cornerRadius: size * 0.22))
      }
    }
    .frame(width: size, height: size)
    .overlay(RoundedRectangle(cornerRadius: size * 0.22).strokeBorder(Color.palette.border, lineWidth: 0.5))
    .accessibilityHidden(true)  // rows say the name themselves
  }
}

#Preview {
  HStack {
    InstitutionLogo(code: "combank", name: "Commercial Bank of Ceylon")
    InstitutionLogo(code: "amana", name: "Amana Bank")
    InstitutionLogo(code: nil, name: "Cash")
  }
  .padding()
}
