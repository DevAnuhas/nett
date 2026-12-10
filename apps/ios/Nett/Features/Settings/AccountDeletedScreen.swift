import NettKit
import SwiftUI

/// Where Delete account lands, signed out (the web's /account-deleted pages): the account is gone,
/// what went (never "every file" when one may be left), the Shortcut to remove, what the hosting
/// providers' logs keep, then "Back to sign in" and the help and legal links. It names no account:
/// by now this iPhone holds nothing of it.
struct AccountDeletedScreen: View {
  @Environment(ShellContext.self) private var shell
  let deleted: DeletedAccount

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        VStack(alignment: .leading, spacing: 12) {
          Text(DeletedAccount.title)
            .font(.title.weight(.semibold))
            .foregroundStyle(Color.palette.textPrimary)
            .accessibilityAddTraits(.isHeader)
          Text(DeletedAccount.lead)
            .foregroundStyle(Color.palette.textPrimary)
        }
        // Muted words, and the link in the accent: the muted style is on the three texts only, so
        // the link doesn't inherit it and read as grey text (UX audit, 9 Dec 2026).
        VStack(alignment: .leading, spacing: 12) {
          Group {
            Text(deleted.whatWent)
            Text(DeletedAccount.shortcut)
            Text(DeletedAccount.traces)
          }
          .foregroundStyle(Color.palette.textMuted)
          Link(destination: LegalLinks.privacyDeletion(webURL: shell.services.config.webURL)) {
            Label(DeletedAccount.tracesLink, systemImage: "arrow.up.right.square")
          }
          .accessibilityHint("Opens in Safari")
        }
        PrimaryButton(DeletedAccount.backToSignIn, systemImage: "arrow.right") {
          shell.gate.dismissDeletedAccount()
        }
        .controlSize(.large)
        LegalLinksRow()
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 32)
      .frame(maxWidth: 480, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .background(Color.palette.page)
  }
}

#Preview("Account deleted") {
  AccountDeletedScreen(deleted: DeletedAccount(filesLeft: false)).shellEnvironment(.preview())
}
#Preview("Account deleted, files left, dark") {
  AccountDeletedScreen(deleted: DeletedAccount(filesLeft: true)).shellEnvironment(.preview())
    .preferredColorScheme(.dark)
}
#Preview("Account deleted, large text") {
  AccountDeletedScreen(deleted: DeletedAccount(filesLeft: false)).shellEnvironment(.preview())
    .dynamicTypeSize(.accessibility3)
}
