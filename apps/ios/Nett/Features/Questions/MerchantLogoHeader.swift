import NettKit
import SwiftUI
import UIKit

private let merchantLogoTransport = URLSessionTransport(timeouts: .short)

struct MerchantLogoHeader<Content: View>: View {
  let asset: MerchantLogo?
  @ViewBuilder let content: () -> Content
  @State private var loaded: Loaded?

  private struct Loaded {
    let asset: MerchantLogo
    let image: UIImage
  }

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      if let loaded, loaded.asset == asset {
        Image(uiImage: loaded.image)
          .resizable()
          .scaledToFit()
          .frame(width: 28, height: 28)
          .clipShape(.rect(cornerRadius: 5))
          .accessibilityHidden(true)
      }
      content()
    }
    .task(id: asset) {
      guard let asset, loaded?.asset != asset, let data = try? await asset.png(using: merchantLogoTransport),
        !Task.isCancelled, let image = UIImage(data: data)
      else { return }
      loaded = Loaded(asset: asset, image: image)
    }
  }
}
