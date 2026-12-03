// Share extension principal class (NSExtensionPrincipalClass = $(PRODUCT_MODULE_NAME).ShareViewController).
// Skeleton from the foundation builder: hosts a SwiftUI placeholder. The capture builder adds the
// statement import flow (docs/ios/ARCHITECTURE.md §7).
import NettKit
import SwiftUI
import UIKit

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: SharePlaceholderView { [weak self] in self?.close() })
    addChild(host)
    host.view.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    host.didMove(toParent: self)
  }

  private func close() {
    extensionContext?.completeRequest(returningItems: nil)
  }
}

struct SharePlaceholderView: View {
  let onClose: () -> Void

  var body: some View {
    NavigationStack {
      ContentUnavailableView(
        "Import a statement",
        systemImage: "doc.text",
        description: Text("Statement import is coming. Storage format v\(NettKit.storageVersion).")
      )
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close", action: onClose)
        }
      }
    }
  }
}
