import NettKit
import SwiftUI

/// The privacy cover (lock on, app not active: the app switcher shows nothing) and the lock
/// screen (locked and active: one button that names the method).
struct LockCover: View {
  let lock: AppLockModel
  let isActive: Bool
  @ScaledMetric(relativeTo: .largeTitle) private var markSize: CGFloat = 56

  var body: some View {
    ZStack {
      Color.palette.page.ignoresSafeArea()
      VStack(spacing: 20) {
        Image(systemName: "lock.fill")
          .font(.system(size: markSize * 0.6))
          .frame(width: markSize, height: markSize)
          .foregroundStyle(Color.palette.accent)
          .accessibilityHidden(true)
        Text("nett")
          .font(.largeTitle.weight(.bold))
          .foregroundStyle(Color.palette.textPrimary)
        if lock.isLocked, isActive {
          Text("nett is locked.")
            .foregroundStyle(Color.palette.textMuted)
          Button {
            Task { await lock.unlock() }
          } label: {
            if lock.isAuthenticating {
              ProgressView()
            } else {
              Text(lock.unlockLabel)
            }
          }
          .buttonStyle(.borderedProminent)
          .controlSize(.large)
          .disabled(lock.isAuthenticating)
          if let message = lock.message {
            Text(message)
              .font(.callout)
              .foregroundStyle(Color.palette.danger)
              .multilineTextAlignment(.center)
          }
        }
      }
      .padding(24)
    }
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isModal)
  }
}

extension View {
  /// The lock's cover over this view whenever the lock is on and the scene is not active (or the
  /// app is locked). Applied to the root and to every sheet the shell presents: an overlay on the
  /// root never covers a presented sheet, and the app switcher would show it.
  func privacyCover(_ lock: AppLockModel) -> some View {
    modifier(PrivacyCover(lock: lock))
  }
}

private struct PrivacyCover: ViewModifier {
  let lock: AppLockModel
  @Environment(\.scenePhase) private var scenePhase

  func body(content: Content) -> some View {
    content.overlay {
      if lock.showsPrivacyCover(isActive: scenePhase == .active) {
        LockCover(lock: lock, isActive: scenePhase == .active)
      }
    }
  }
}

#Preview("Locked") {
  LockCover(lock: AppLockModel(preferences: .inMemory(), authenticator: PreviewAuthenticator()), isActive: true)
}
#Preview("Cover, dark") {
  LockCover(lock: AppLockModel(preferences: .inMemory(), authenticator: PreviewAuthenticator()), isActive: false)
    .preferredColorScheme(.dark)
}
#Preview("Large text") {
  LockCover(lock: AppLockModel(preferences: .inMemory(), authenticator: PreviewAuthenticator()), isActive: true)
    .dynamicTypeSize(.accessibility3)
}
