import NettKit
import SwiftUI

/// Setup's lock question (owner, 4 Dec 2026, refining D2): "Lock Nett with Face ID?" for someone
/// new to the lock on this iPhone, before the setup steps. Nothing is asked to reach it: Face ID
/// is asked only after "Enable Face ID". Whatever that comes to, setup moves on; the lock is on
/// only after a success. "Not now" leaves it off. Asked once; Settings keeps the switch.
struct AppLockOfferScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var enabled = false

  var body: some View {
    let method = shell.lock.method
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        Image(systemName: AppLockOfferText.symbol(method))
          .font(.largeTitle)
          .foregroundStyle(Color.palette.accent)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 8) {
          Text(AppLockOfferText.eyebrow)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color.palette.textMuted)
          Text(AppLockOfferText.title(method))
            .font(.largeTitle.weight(.bold))
            .foregroundStyle(Color.palette.textPrimary)
            .accessibilityAddTraits(.isHeader)
          Text(AppLockOfferText.body(method)).foregroundStyle(Color.palette.textMuted)
        }
        Text(AppLockOfferText.footnote)
          .font(.footnote)
          .foregroundStyle(Color.palette.textMuted)
      }
      .padding(20)
      .frame(maxWidth: 560, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .background(Color.palette.page)
    .safeAreaInset(edge: .bottom) { footer(method) }
    .sensoryFeedback(.success, trigger: enabled)
  }

  /// One primary button (Enable), "Not now" beside it as the secondary one.
  private func footer(_ method: DeviceOwnerMethod) -> some View {
    VStack(spacing: 8) {
      PrimaryButton(
        AppLockOfferText.enable(method), systemImage: AppLockOfferText.symbol(method),
        work: .working(when: shell.lock.isAuthenticating)
      ) {
        Task {
          let outcome = await shell.gate.answerLockOffer(enable: true)
          if outcome == .success { enabled = true }
        }
      }
      .controlSize(.large)
      Button(AppLockOfferText.notNow) {
        Task { await shell.gate.answerLockOffer(enable: false) }
      }
      .buttonStyle(.nettSecondary)
      .controlSize(.large)
      .frame(maxWidth: .infinity)
      .disabled(shell.lock.isAuthenticating)
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 12)
    .background(Color.palette.page)
  }
}

#Preview("Lock offer") {
  let shell = ShellContext.preview()
  AppLockOfferScreen().shellEnvironment(shell)
}
#Preview("Lock offer, dark, large text") {
  let shell = ShellContext.preview()
  AppLockOfferScreen().shellEnvironment(shell).preferredColorScheme(.dark).dynamicTypeSize(.accessibility3)
}
