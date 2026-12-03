import AuthenticationServices
import NettKit
import SwiftUI

/// "Sign in faster next time: add a passkey", once after an email sign-in (§3.1; the web's
/// PasskeyPrompt as a sheet). "Not now" is remembered on this iPhone for 30 days.
struct PasskeyOfferSheet: View {
  let model: PasskeyOfferModel
  @Environment(\.authorizationController) private var authorizationController

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Image(systemName: "person.badge.key.fill")
        .font(.largeTitle)
        .foregroundStyle(Color.palette.accent)
        .accessibilityHidden(true)
      switch model.phase {
      case .added:
        Text("Passkey added. Next time, choose Sign in with a passkey.")
          .font(.title3.weight(.semibold))
        Button("Done") { model.close() }
          .buttonStyle(.borderedProminent)
          .controlSize(.large)
          .frame(maxWidth: .infinity)
      case .hidden, .offer, .adding, .failed:
        Text(PasskeyOfferPolicy.title)
          .font(.title3.weight(.semibold))
        if case .failed(let message) = model.phase {
          Text(message).foregroundStyle(Color.palette.danger)
        } else {
          Text(PasskeyOfferPolicy.body).foregroundStyle(Color.palette.textMuted)
        }
        Button {
          let sheets = PasskeySheets(controller: authorizationController)
          Task { await model.add(present: sheets.register) }
        } label: {
          HStack {
            if model.phase == .adding { ProgressView() }
            Text("Add a passkey")
          }
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(model.phase == .adding)
        Button("Not now") { model.notNow() }
          .buttonStyle(.bordered)
          .controlSize(.large)
          .frame(maxWidth: .infinity)
          .disabled(model.phase == .adding)
      }
    }
    .padding(24)
    .frame(maxWidth: .infinity, alignment: .leading)
    .presentationDetents([.medium])
    .presentationBackground(Color.palette.raised)
    .sensoryFeedback(.success, trigger: model.phase) { _, new in new == .added }
  }
}

#Preview("Offer") {
  let shell = ShellContext.preview()
  Color.clear.sheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
}
#Preview("Offer, dark") {
  let shell = ShellContext.preview()
  Color.clear.sheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
    .preferredColorScheme(.dark)
}
#Preview("Offer, large text") {
  let shell = ShellContext.preview()
  Color.clear.sheet(isPresented: .constant(true)) { PasskeyOfferSheet(model: shell.gate.passkeyOffer) }
    .dynamicTypeSize(.accessibility3)
}
