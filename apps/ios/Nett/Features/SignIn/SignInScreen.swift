import AuthenticationServices
import NettKit
import SwiftUI

/// Sign in (§3, §10.2). In `code` mode (the default) the email with its 6-digit code is the one
/// prominent action and the passkey follows "or", as on the web with codes on; the code step takes
/// the code by typing, pasting or Mail's AutoFill and checks it at the sixth digit. In `pkce` mode
/// (today's server) the passkey leads and the email link has its "Link sent" state. The passkey
/// AutoFill on the email field works in both. The web's wording (apps/web/src/components/auth/**).
struct SignInScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.authorizationController) private var authorizationController
  @Environment(\.openURL) private var openURL
  @FocusState private var emailFocused: Bool
  @FocusState private var codeFocused: Bool
  @State private var autoFill: Task<Void, Never>?
  /// What the code field shows: the model keeps only six digits, and the field is set back to that
  /// (a binding that refuses a change would leave the refused text on screen).
  @State private var codeText = ""

  private var model: SignInModel { shell.gate.signIn }
  private var sheets: PasskeySheets { PasskeySheets(controller: authorizationController) }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        header
        notices
        switch model.stage {
        case .enterEmail:
          if model.emailIsPrimary { emailFirst } else { passkeyFirst }
        case .sent(let email): sent(email)
        case .enterCode(let email): codeStep(email)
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
      if case .enterCode = stage {} else { codeText = "" }
    }
    .onChange(of: model.code) { _, code in
      if codeText != code { codeText = code }
    }
    .sensoryFeedback(.success, trigger: model.stage) { _, new in new != .enterEmail }
    .sensoryFeedback(.warning, trigger: model.codeMessage) { _, new in new != nil }
  }

  // MARK: Parts

  private var header: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Nett")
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

  /// `code` mode: the email and "Email me a code" first and prominent, then "or" and the passkey.
  private var emailFirst: some View {
    VStack(alignment: .leading, spacing: 24) {
      VStack(alignment: .leading, spacing: 8) {
        emailField
        PrimaryButton(
          model.sendLabel, systemImage: "envelope", work: .working(when: model.isSending), action: sendEmail
        )
        .controlSize(.large)
        Button(SignInModel.haveCodeLabel) { model.haveCode() }
          .buttonStyle(.borderless)
          .frame(maxWidth: .infinity, minHeight: 44)
      }
      orDivider
      VStack(alignment: .leading, spacing: 8) {
        Button(action: signInWithPasskey) {
          WorkingLabel(model.passkeyLabel, systemImage: "person.badge.key.fill").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .buttonWork(.working(when: model.isPasskeyPending))
        passkeyFootnote
      }
    }
  }

  /// `pkce` mode: the passkey first and prominent, then "or" and the email link.
  private var passkeyFirst: some View {
    VStack(alignment: .leading, spacing: 24) {
      VStack(alignment: .leading, spacing: 8) {
        PrimaryButton(
          model.passkeyLabel, systemImage: "person.badge.key.fill", work: .working(when: model.isPasskeyPending),
          action: signInWithPasskey
        )
        .controlSize(.large)
        passkeyFootnote
      }
      orDivider
      VStack(alignment: .leading, spacing: 8) {
        emailField
        Button(action: sendEmail) {
          WorkingLabel(model.sendLabel, systemImage: "envelope").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .buttonWork(.working(when: model.isSending))
      }
    }
  }

  /// The email field with its refusal and timed notice under it.
  @ViewBuilder private var emailField: some View {
    Text("Email").font(.subheadline.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
    TextField("you@example.com", text: Bindable(model).email)
      .textContentType(.username)
      .keyboardType(.emailAddress)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .submitLabel(.send)
      .focused($emailFocused)
      .onSubmit(sendEmail)
      .padding(.horizontal, 14)
      .frame(minHeight: 48)
      .background(Color.palette.card, in: .rect(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.palette.border))
      .accessibilityLabel("Email")
    if let message = model.message {
      Text(message).font(.callout).foregroundStyle(Color.palette.danger)
    }
    limitNotice
  }

  @ViewBuilder private var passkeyFootnote: some View {
    if let error = model.passkeyError {
      Text(error).font(.callout).foregroundStyle(Color.palette.danger)
    } else {
      Text(model.passkeyHint).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
  }

  private var orDivider: some View {
    HStack(spacing: 12) {
      Rectangle().fill(Color.palette.border).frame(height: 1)
      Text("or").font(.footnote).foregroundStyle(Color.palette.textMuted)
      Rectangle().fill(Color.palette.border).frame(height: 1)
    }
    .accessibilityHidden(true)
  }

  /// The code step: one field (Mail's AutoFill, paste "123 456", or typing), checked at the sixth
  /// digit; "Sign in" for a second try; a new code after the countdown; another address.
  private func codeStep(_ email: String) -> some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        Text(SignInModel.codeTitle).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
        if let body = model.codeBody {
          Text(body).font(.callout).foregroundStyle(Color.palette.textMuted)
        }
      }

      VStack(alignment: .leading, spacing: 8) {
        Text(SignInModel.codeFieldLabel)
          .font(.subheadline.weight(.medium))
          .foregroundStyle(Color.palette.textPrimary)
        TextField("6-digit code", text: $codeText)
          .textContentType(.oneTimeCode)
          .keyboardType(.numberPad)
          .font(.title2.monospacedDigit())
          .multilineTextAlignment(.center)
          .focused($codeFocused)
          .padding(.horizontal, 14)
          .frame(minHeight: 56)
          .background(Color.palette.card, in: .rect(cornerRadius: 12))
          .overlay(
            RoundedRectangle(cornerRadius: 12)
              .strokeBorder(model.codeMessage == nil ? Color.palette.border : Color.palette.danger))
          .accessibilityLabel(SignInModel.codeFieldLabel)
          .accessibilityHint("The 6-digit code from the email Nett sent to \(email)")
          .onChange(of: codeText) { _, typed in codeTyped(typed) }
          .onAppear { codeFocused = true }
        if let message = model.codeMessage {
          Text(message).font(.callout).foregroundStyle(Color.palette.danger)
        }
        TimelineView(.periodic(from: .now, by: 1)) { context in
          if let notice = model.verifyLimitNotice(at: context.date) {
            Text(notice)
              .font(.callout)
              .foregroundStyle(Color.palette.warning)
              .accessibilityAddTraits(.updatesFrequently)
          }
        }
      }

      TimelineView(.periodic(from: .now, by: 1)) { context in
        PrimaryButton(model.verifyLabel, systemImage: "arrow.right.circle", work: .working(when: model.isVerifying)) {
          codeFocused = false
          Task { await model.verifyCode() }
        }
        .controlSize(.large)
        .disabled(!model.isVerifying && !model.canVerify(at: context.date))
      }

      VStack(alignment: .leading, spacing: 8) {
        TimelineView(.periodic(from: .now, by: 1)) { context in
          VStack(alignment: .leading, spacing: 6) {
            Button {
              Task { await model.sendNewCode() }
            } label: {
              WorkingLabel(SignInModel.newCodeLabel, systemImage: "envelope").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .buttonWork(.working(when: model.isSending))
            .disabled(model.secondsUntilResend(at: context.date) > 0)
            if let wait = model.newCodeWait(at: context.date) {
              Text(wait).font(.footnote).foregroundStyle(Color.palette.textMuted)
            }
          }
        }
        if let notice = model.codeNotice {
          Text(notice).font(.callout).foregroundStyle(Color.palette.textPrimary)
        }
        if let message = model.message {
          Text(message).font(.callout).foregroundStyle(Color.palette.danger)
        }
        limitNotice
      }

      Button(SignInModel.differentEmailLabel) {
        codeText = ""
        model.useDifferentEmail()
      }
      .buttonStyle(.borderless)
      .frame(maxWidth: .infinity, minHeight: 44)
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

      PrimaryButton("Open Mail", systemImage: "envelope.open") {
        if let mail = URL(string: "message://") { openURL(mail) }
      }
      .controlSize(.large)

      TimelineView(.periodic(from: .now, by: 1)) { context in
        Button {
          Task { await model.resend() }
        } label: {
          WorkingLabel(model.resendLabel(at: context.date)).frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .buttonWork(.working(when: model.isSending))
        .disabled(model.secondsUntilResend(at: context.date) > 0)
      }

      if let message = model.message {
        Text(message).font(.callout).foregroundStyle(Color.palette.danger)
      }
      limitNotice

      Button(SignInModel.differentEmailLabel) { model.useDifferentEmail() }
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

  private func sendEmail() {
    emailFocused = false
    Task { await model.sendEmail() }
  }

  /// Keeps the field to the model's six digits and checks a complete code by itself.
  private func codeTyped(_ typed: String) {
    model.code = typed
    if typed != model.code { codeText = model.code }
    Task { await model.submitIfComplete() }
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
