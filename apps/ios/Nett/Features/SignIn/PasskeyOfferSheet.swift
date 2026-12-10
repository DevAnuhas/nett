import AuthenticationServices
import NettKit
import SwiftUI

/// "Sign in faster next time: add a passkey", once after an email sign-in (§3.1; the web's
/// PasskeyPrompt as a sheet). "Not now" is remembered on this iPhone for 30 days. On the page colour
/// like every other sheet, its buttons full width, "Add a passkey" with Settings' icon (UX audit,
/// 9 Dec 2026).
struct PasskeyOfferSheet: View {
  let model: PasskeyOfferModel
  @Environment(\.authorizationController) private var authorizationController

  var body: some View {
    // Full height like every sheet (UI6): the offer reads from the top, and scrolls at the largest
    // text sizes instead of being cut off.
    ScrollView {
      offer
    }
    .scrollBounceBehavior(.basedOnSize)
    .presentationBackground(Color.palette.page)
    .sensoryFeedback(.success, trigger: model.phase) { _, new in new == .added }
  }

  private var offer: some View {
    VStack(alignment: .leading, spacing: 16) {
      Image(systemName: "person.badge.key.fill")
        .font(.largeTitle)
        .foregroundStyle(Color.palette.accent)
        .accessibilityHidden(true)
      switch model.phase {
      case .added:
        Text("Passkey added. Next time, choose Sign in with a passkey.")
          .font(.title3.weight(.semibold))
        PrimaryButton("Done") { model.close() }
          .controlSize(.large)
      case .hidden, .offer, .adding, .failed:
        Text(PasskeyOfferPolicy.title)
          .font(.title3.weight(.semibold))
        if case .failed(let message) = model.phase {
          Text(message).foregroundStyle(Color.palette.danger)
        } else {
          Text(PasskeyOfferPolicy.body).foregroundStyle(Color.palette.textMuted)
        }
        PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill", work: .working(when: model.phase == .adding)) {
          let sheets = PasskeySheets(controller: authorizationController)
          Task { await model.add(present: sheets.register) }
        }
        .controlSize(.large)
        Button("Not now") { model.notNow() }
          .buttonStyle(.nettSecondary)
          .controlSize(.large)
          .frame(maxWidth: .infinity)
          .disabled(model.phase == .adding)
      }
    }
    .padding(24)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

#Preview("Offer") {
  let shell = ShellContext.preview()
  Color.clear.nettSheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
}
#Preview("Offer, dark") {
  let shell = ShellContext.preview()
  Color.clear.nettSheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
    .preferredColorScheme(.dark)
}
#Preview("Offer, large text") {
  let shell = ShellContext.preview()
  Color.clear.nettSheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
    .dynamicTypeSize(.accessibility3)
}
