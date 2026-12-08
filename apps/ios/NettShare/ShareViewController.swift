// Share extension principal class (NSExtensionPrincipalClass = $(PRODUCT_MODULE_NAME).ShareViewController).
// One statement file shared from Mail, Files or Safari -> "Import statement" -> the same result
// words as the app -> "Open in nett" (docs/ios/ARCHITECTURE.md §7). The logic is NettKit's
// `ShareImportModel`; this file wires it to the extension context and hosts the SwiftUI view.
import NettKit
import SwiftUI
import UIKit

final class ShareViewController: UIViewController {
  private var model: ShareImportModel?

  override func viewDidLoad() {
    super.viewDidLoad()
    let content: AnyView
    if let config = try? NettConfig.fromBundle() {
      let services = AppServices.live(config: config)
      let sessions = services.sessions
      let model = ShareImportModel(
        api: services.api, authState: { await sessions.state }, appGroupURL: services.appGroupURL,
        urlScheme: config.urlScheme)
      self.model = model
      content = AnyView(
        ShareImportView(
          model: model,
          openInNett: { [weak self] url in self?.openInNett(url) },
          close: { [weak self] in self?.close() }))
      Task { [weak self] in
        let providers = (self?.extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        await model.start { await ShareImportModel.loadStatement(from: providers) }
      }
    } else {
      content = AnyView(ShareSetupProblemView(close: { [weak self] in self?.close() }))
    }
    host(content)
  }

  private func host(_ content: AnyView) {
    let host = UIHostingController(rootView: content)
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

  /// The pending route is already written; iOS may or may not let a share extension open the app.
  /// When it does, the sheet closes; when it does not, the view says nett opens on the import next
  /// time.
  private func openInNett(_ url: URL) {
    guard let context = extensionContext else { return }
    context.open(url) { [weak self] opened in
      guard opened else { return }
      Task { @MainActor in self?.close() }
    }
  }

  private func close() {
    extensionContext?.completeRequest(returningItems: nil)
  }
}

/// The Info.plist keys did not parse: a build problem, not the owner's.
private struct ShareSetupProblemView: View {
  let close: () -> Void

  var body: some View {
    NavigationStack {
      ContentUnavailableView(
        "Nett can't import from here yet",
        systemImage: "exclamationmark.triangle",
        description: Text("Open Nett and import the statement from Add → Import statement.")
      )
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close", action: close) }
      }
    }
  }
}
