import NettKit
import SwiftUI

/// The one-time AI notice over the tabs (`AINoticeModel`): "How Nett uses AI" with "Agree and turn
/// on" and "Not now", once the splash, the passkey offer and any other sheet are gone. Words and
/// placement are proposed for the owner (DECISIONS-FOR-OWNER, "Proposed in the build").
struct AINoticeHost: ViewModifier {
  @Environment(ShellContext.self) private var shell
  @State private var notice: AINoticeModel?

  func body(content: Content) -> some View {
    content
      .task(id: shell.gate.profile) { check() }
      .onChange(of: shell.splash.isShowing) { check() }
      .onChange(of: shell.gate.passkeyOffer.isPresented) { check() }
      .onChange(of: shell.router.sheet) { check() }
      .nettSheet(
        isPresented: Binding(
          get: { notice?.isPresented == true },
          set: { shown in if !shown { notice?.sheet?.closeDisclosure() } }),
        onDismiss: {
          if let userId = shell.gate.profile?.userId { notice?.closed(userId: userId) }
        }
      ) {
        if let sheet = notice?.sheet {
          AIDisclosureSheet(model: sheet) { saved in shell.gate.update(profile: saved) }
            .privacyCover(shell.lock)
        }
      }
  }

  private func check() {
    if notice == nil { notice = AINoticeModel(api: shell.services.api, preferences: shell.preferences) }
    let blocked = shell.splash.isShowing || shell.gate.passkeyOffer.isPresented || shell.router.sheet != nil
    notice?.check(shell.gate.profile, blocked: blocked)
  }
}

extension View {
  /// The one-time AI notice (`AINoticeHost`).
  func aiNotice() -> some View {
    modifier(AINoticeHost())
  }
}
