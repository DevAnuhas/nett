import AuthenticationServices
import NettKit
import SwiftUI

/// Sign in (§3, §10.2): a passkey first (button and AutoFill on the email field), or an email link
/// with its "Link sent" state. The web's wording (apps/web/src/components/auth/**).
struct SignInScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.authorizationController) private var authorizationController
  @Environment(\.openURL) private var openURL
  @FocusState private var emailFocused: Bool
  @State private var autoFill: Task<Void, Never>?

  private var model: SignInModel { shell.gate.signIn }
  private var sheets: PasskeySheets { PasskeySheets(controller: authorizationController) }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        header
        notices
        switch model.stage {
        case .enterEmail: enterEmail
        case .sent(let email): sent(email)
        }
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 32)
      .frame(maxWidth: 480, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .background(Color.palette.page)
    .overlay {
      if model.isCompletingLink {
        ProgressView("Signing you in")
          .padding(24)
          .background(Color.palette.raised, in: .rect(cornerRadius: 16))
      }
    }
    .onAppear(perform: startAutoFill)
    .onDisappear(perform: stopAutoFill)
    .onChange(of: model.stage) { _, stage in
      if stage == .enterEmail { startAutoFill() } else { stopAutoFill() }
    }
    .sensoryFeedback(.success, trigger: model.stage) { _, new in new != .enterEmail }
  }

  // MARK: Parts

  private var header: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("nett")
        .font(.largeTitle.weight(.bold))
        .foregroundStyle(Color.palette.accent)
        .accessibilityAddTraits(.isHeader)
      Text(SignInModel.title)
        .font(.title.weight(.semibold))
        .foregroundStyle(Color.palette.textPrimary)
      Label {
        Text(SignInModel.purpose)
      } icon: {
        Image(systemName: "checkmark.seal.fill").foregroundStyle(Color.palette.accent)
      }
      .foregroundStyle(Color.palette.textMuted)
    }
  }

  @ViewBuilder private var notices: some View {
    if let notice = shell.gate.signOutNotice {
      Callout(text: notice, systemImage: "info.circle")
    }
    if let error = model.linkError {
      Callout(text: error, systemImage: "exclamationmark.triangle", tint: Color.palette.warning)
    }
  }

  private var enterEmail: some View {
    VStack(alignment: .leading, spacing: 24) {
      VStack(alignment: .leading, spacing: 8) {
        Button(action: signInWithPasskey) {
          HStack {
            if model.isPasskeyPending { ProgressView() } else { Image(systemName: "person.badge.key.fill") }
            Text(model.passkeyLabel)
          }
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(model.isPasskeyPending)
        if let error = model.passkeyError {
          Text(error).font(.callout).foregroundStyle(Color.palette.danger)
        } else {
          Text(SignInModel.passkeyHint).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
      }

      HStack(spacing: 12) {
        Rectangle().fill(Color.palette.border).frame(height: 1)
        Text("or").font(.footnote).foregroundStyle(Color.palette.textMuted)
        Rectangle().fill(Color.palette.border).frame(height: 1)
      }
      .accessibilityHidden(true)

      VStack(alignment: .leading, spacing: 8) {
        Text("Email").font(.subheadline.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
        TextField("you@example.com", text: Bindable(model).email)
          .textContentType(.username)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.send)
          .focused($emailFocused)
          .onSubmit(sendLink)
          .padding(.horizontal, 14)
          .frame(minHeight: 48)
          .background(Color.palette.card, in: .rect(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.palette.border))
          .accessibilityLabel("Email")
        if let message = model.message {
          Text(message).font(.callout).foregroundStyle(Color.palette.danger)
        }
        limitNotice
        Button(action: sendLink) {
          HStack {
            if model.isSending { ProgressView() } else { Image(systemName: "envelope") }
            Text(model.sendLabel)
          }
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(model.isSending)
      }
    }
  }

  private func sent(_ email: String) -> some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        Text(SignInModel.sentTitle).font(.title2.weight(.semibold))
        Text("Link sent to \(email)").foregroundStyle(Color.palette.textPrimary)
        Text(model.sentBody).font(.callout).foregroundStyle(Color.palette.textMuted)
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.palette.card, in: .rect(cornerRadius: 14))
      .accessibilityElement(children: .combine)

      Button {
        if let mail = URL(string: "message://") { openURL(mail) }
      } label: {
        Label("Open Mail", systemImage: "envelope.open").frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .controlSize(.large)

      TimelineView(.periodic(from: .now, by: 1)) { context in
        Button {
          Task { await model.resend() }
        } label: {
          HStack {
            if model.isSending { ProgressView() }
            Text(model.resendLabel(at: context.date)).monospacedDigit()
          }
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(model.isSending || model.secondsUntilResend(at: context.date) > 0)
      }

      if let message = model.message {
        Text(message).font(.callout).foregroundStyle(Color.palette.danger)
      }
      limitNotice

      Button("Use a different email") { model.useDifferentEmail() }
        .buttonStyle(.borderless)
        .frame(maxWidth: .infinity)
    }
  }

  /// The timed refusal, counted down live (the web's LiveNotice).
  private var limitNotice: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      if let notice = model.limitNotice(at: context.date) {
        Text(notice)
          .font(.callout)
          .foregroundStyle(Color.palette.warning)
          .accessibilityAddTraits(.updatesFrequently)
      }
    }
  }

  // MARK: Actions

  private func sendLink() {
    emailFocused = false
    Task { await model.sendLink() }
  }

  private func signInWithPasskey() {
    stopAutoFill()
    let sheets = sheets
    Task {
      await model.signInWithPasskey(present: sheets.assert)
      if shell.gate.phase == .signedOut, model.stage == .enterEmail { startAutoFill() }
    }
  }

  /// The passkey suggestion on the email field; its failures stay quiet (#24).
  private func startAutoFill() {
    guard autoFill == nil, model.stage == .enterEmail else { return }
    let sheets = sheets
    autoFill = Task {
      await model.autoFillPasskey(present: sheets.autoFill)
      autoFill = nil
    }
  }

  private func stopAutoFill() {
    autoFill?.cancel()
    autoFill = nil
  }
}

/// A short line in a card with an icon (notices on sign-in and elsewhere in the shell).
struct Callout: View {
  let text: String
  let systemImage: String
  var tint: Color = Color.palette.accent

  var body: some View {
    Label {
      Text(text).foregroundStyle(Color.palette.textPrimary)
    } icon: {
      Image(systemName: systemImage).foregroundStyle(tint)
    }
    .font(.callout)
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color.palette.card, in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .combine)
  }
}

#Preview("Sign in") {
  SignInScreen().shellEnvironment(.preview())
}
#Preview("Sign in, dark") {
  SignInScreen().shellEnvironment(.preview()).preferredColorScheme(.dark)
}
#Preview("Sign in, large text") {
  SignInScreen().shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
