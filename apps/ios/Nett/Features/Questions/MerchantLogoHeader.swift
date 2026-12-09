import NettKit
import SwiftUI
import UIKit

private let merchantLogoTransport = URLSessionTransport(timeouts: .short)

/// A group card's heading with the merchant's logo before it. Once the card knows it has a logo,
/// its slot is kept while the image downloads, so the title doesn't jump sideways when it lands
/// (UX audit, 9 Dec 2026); a logo that can't be read gives the slot back. The logo grows with the text.
struct MerchantLogoHeader<Content: View>: View {
  let asset: MerchantLogo?
  @ViewBuilder let content: () -> Content
  @State private var loaded: Loaded?
  /// A logo that couldn't be read: its slot is given back.
  @State private var failed: MerchantLogo?
  @ScaledMetric(relativeTo: .headline) private var logoSize: CGFloat = 28
  @ScaledMetric(relativeTo: .headline) private var logoRadius: CGFloat = 5

  private struct Loaded {
    let asset: MerchantLogo
    let image: UIImage
  }

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      if let asset, failed != asset {
        Group {
          if let loaded, loaded.asset == asset {
            Image(uiImage: loaded.image).resizable().scaledToFit()
          } else {
            Color.clear
          }
        }
        .frame(width: logoSize, height: logoSize)
        .clipShape(.rect(cornerRadius: logoRadius))
        .accessibilityHidden(true)
      }
      content()
    }
    .task(id: asset) {
      guard let asset, loaded?.asset != asset else { return }
      let data = try? await asset.png(using: merchantLogoTransport)
      guard !Task.isCancelled else { return }
      if let data, let image = UIImage(data: data) {
        loaded = Loaded(asset: asset, image: image)
      } else {
        failed = asset
      }
    }
  }
}
