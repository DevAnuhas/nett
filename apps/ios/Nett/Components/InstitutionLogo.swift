import SwiftUI

/// A bank's or wallet's logo from the bundled `Institutions/<code>` images (copied from the web by
/// `apps/ios/scripts/copy-logos.ts`), or a monogram tile when there is none, as on the web.
struct InstitutionLogo: View {
  let code: String?
  /// Full name: the monogram's source and the accessibility label.
  let name: String
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 32

  init(code: String?, name: String) {
    self.code = code
    self.name = name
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
        Text(Self.monogram(name))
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

  /// Up to two initials of the significant words: "Bank of Ceylon" -> "BC", "Amana Bank" -> "AB".
  static func monogram(_ name: String) -> String {
    let skip: Set<String> = ["of", "the", "and", "&"]
    let words = name.split(separator: " ").filter { !skip.contains($0.lowercased()) }
    let letters = words.prefix(2).compactMap(\.first).map(String.init)
    return letters.isEmpty ? "?" : letters.joined().uppercased()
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
