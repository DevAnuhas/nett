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
      .task(id: shell.gate.profile) { await check() }
      .onChange(of: shell.splash.isShowing) { Task { await check() } }
      .onChange(of: shell.gate.passkeyOffer.isPresented) { Task { await check() } }
      .onChange(of: shell.router.sheet) { Task { await check() } }
      .onChange(of: shell.hasPendingLink) { Task { await check() } }
      // After unlocking, one turn later: a waiting link opens first, and wins.
      .onChange(of: shell.lock.isLocked) { _, locked in
        guard !locked else { return }
        Task {
          await Task.yield()
          await check()
        }
      }
      .nettSheet(
        isPresented: Binding(
          get: { notice?.isPresented == true },
          set: { shown in if !shown { notice?.sheet?.closeDisclosure() } }),
        onDismiss: {
          guard let shown = notice else { return }
          Task {
            await shell.gate.closeNotice(shown)
            if notice === shown { notice = nil }
            if await shell.gate.activeSession() != shown.session { await check() }
          }
        }
      ) {
        if let notice, let sheet = notice.sheet {
          AIDisclosureSheet(model: sheet) { saved in
            Task { await shell.gate.updateAIProfile(saved, session: notice.session) }
          }
            .privacyCover(shell.lock)
        }
      }
  }

  private func check() async {
    let session = await shell.gate.activeSession()
    if let notice {
      if notice.session != session { notice.closed(userId: nil) }
      return
    }
    guard let session, let profile = shell.gate.profile, profile.userId == session.userId else { return }
    let blocked = AINoticeModel.isBlocked(
      isSplashShowing: shell.splash.isShowing, isLocked: shell.lock.isLocked, hasPendingLink: shell.hasPendingLink,
      isPasskeyOfferShown: shell.gate.passkeyOffer.isPresented, isSheetOpen: shell.router.sheet != nil)
    let candidate = AINoticeModel(api: shell.services.api, preferences: shell.preferences, session: session)
    candidate.check(profile, blocked: blocked)
    if candidate.isPresented { notice = candidate }
  }
}

extension View {
  /// The one-time AI notice (`AINoticeHost`).
  func aiNotice() -> some View {
    modifier(AINoticeHost())
  }
}
