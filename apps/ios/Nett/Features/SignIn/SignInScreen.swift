import AuthenticationServices
import NettKit
import SwiftUI

/// Sign in (§3, §10.2). "Email me a sign-in link" is the one prominent action and the passkey
/// follows "or" (also offered as AutoFill on the email field). "Check your email" leads with the
/// link and offers the 6-digit code as the secondary path, for the branded email that shows one:
/// typed, pasted or from Mail's AutoFill, checked at the sixth digit. There is no mode: the screen
/// is the same before and after the Resend cutover. Under every step, as the web shows it under its
/// form: "Explore the demo" (D8). The web's wording where the web says it
/// (apps/web/src/components/auth/**). One sign-in at a time: while one runs every other way in is
/// disabled, and "Signing you in" takes every tap (`SignInModel.isBusy`; UX audit, 9 Dec 2026).
struct SignInScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.authorizationController) private var authorizationController
  @Environment(\.openURL) private var openURL
  private enum Field: Hashable { case email, code }
  @FocusState private var focus: Field?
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
        case .enterEmail: emailFirst
        case .sent(let email): sent(email)
        }
        demoEntry
        // Help and the legal pages, as the web's sign-in shows them.
        LegalLinksRow()
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 32)
      .frame(maxWidth: 480, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    // The code field is a number pad, which has no return key: Done puts it away.
    .keyboardFieldBar($focus, order: model.stage == .enterEmail ? [.email] : [.code])
    .background(Color.palette.page)
    .overlay {
      if model.isCompletingLink {
        ZStack {
          // Takes every tap while the link signs in: nothing under it can start a second sign-in.
          Color.clear.contentShape(.rect)
          ProgressView("Signing you in")
            .padding(24)
            .background(Color.palette.raised, in: .rect(cornerRadius: 16))
        }
      }
    }
    .onAppear(perform: startAutoFill)
    // Nett may have been closed while the person was in Mail: "Check your email" comes back.
    .task { await model.resumeSentEmail() }
    .onDisappear(perform: stopAutoFill)
    .onChange(of: model.stage) { _, stage in
      if stage == .enterEmail { startAutoFill() } else { stopAutoFill() }
      if case .sent = stage {} else { codeText = "" }
    }
    .onChange(of: model.code) { _, code in
      if codeText != code { codeText = code }
    }
    .sensoryFeedback(.success, trigger: model.emailsSent)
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

  /// The email and "Email me a sign-in link" first and prominent, then "or" and the passkey.
  private var emailFirst: some View {
    VStack(alignment: .leading, spacing: 24) {
      VStack(alignment: .leading, spacing: 8) {
        emailField
        PrimaryButton(
          model.sendLabel, systemImage: "envelope", work: .working(when: model.isSending),
          sizingTitle: SignInModel.sendTitle, action: sendEmail
        )
        .controlSize(.large)
        .disabled(model.isBusy)
      }
      orDivider
      VStack(alignment: .leading, spacing: 8) {
        Button(action: signInWithPasskey) {
          WorkingLabel(model.passkeyLabel, systemImage: "person.badge.key.fill", sizingTitle: SignInModel.passkeyPendingTitle)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettSecondary)
        .controlSize(.large)
        .buttonWork(.working(when: model.isPasskeyPending))
        .disabled(model.isBusy)
        passkeyFootnote
      }
    }
  }

  /// The email field with its refusal and timed notice under it. The visible "Email" is for the eye:
  /// the field says it to VoiceOver, once (UX audit, 9 Dec 2026: it was read twice).
  @ViewBuilder private var emailField: some View {
    Text("Email").font(.subheadline.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
      .accessibilityHidden(true)
    TextField("you@example.com", text: Bindable(model).email)
      .textContentType(.username)
      .keyboardType(.emailAddress)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .submitLabel(.send)
      .focused($focus, equals: .email)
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
      Text(SignInModel.passkeyHint).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
  }

  /// "Explore the demo" under a rule, as the web's DemoEntry sits under its form (border-t): the
  /// shared sample workspace, signed into without a password. A refusal replaces the line under it.
  private var demoEntry: some View {
    VStack(alignment: .leading, spacing: 12) {
      Rectangle().fill(Color.palette.border).frame(height: 1).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 8) {
        Button {
          Task { await model.exploreDemo() }
        } label: {
          WorkingLabel(SignInModel.demoLabel, systemImage: "binoculars").frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettSecondary)
        .controlSize(.large)
        .buttonWork(.working(when: model.isEnteringDemo))
        .disabled(model.isBusy)
        if let error = model.demoError {
          Text(error).font(.callout).foregroundStyle(Color.palette.danger)
        } else {
          Text(SignInModel.demoNote).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
      }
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

  /// "Check your email": the link first (Open Mail is the step's one prominent button), then the
  /// code as the secondary path, a new email after the countdown, and another address.
  private func sent(_ email: String) -> some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        Text(SignInModel.sentTitle).font(.title2.weight(.semibold))
        Text(SignInModel.sentTo(email)).foregroundStyle(Color.palette.textPrimary)
        Text(SignInModel.sentBody).font(.callout).foregroundStyle(Color.palette.textMuted)
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.palette.card, in: .rect(cornerRadius: 14))
      .accessibilityElement(children: .combine)

      PrimaryButton(SignInModel.openMailLabel, systemImage: "envelope.open") {
        if let mail = URL(string: "message://") { openURL(mail) }
      }
      .controlSize(.large)

      codeEntry(email)

      VStack(alignment: .leading, spacing: 8) {
        TimelineView(.periodic(from: .now, by: 1)) { context in
          Button {
            Task { await model.resend() }
          } label: {
            WorkingLabel(model.resendLabel(at: context.date), sizingTitle: SignInModel.resendTitle)
              .frame(maxWidth: .infinity)
          }
          .buttonStyle(.nettSecondary)
          .controlSize(.large)
          .buttonWork(.working(when: model.isSending))
          .disabled(model.secondsUntilResend(at: context.date) > 0 || model.isBusy)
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
      .disabled(model.isBusy)
    }
  }

  /// The code, for an email that shows one: Mail's AutoFill, a paste ("123 456") or typing, checked
  /// at the sixth digit; "Sign in" appears with six digits, for another try. The field never takes
  /// the keyboard by itself: the link is the way in, and today's email has no code.
  private func codeEntry(_ email: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(SignInModel.codeHint).font(.callout).foregroundStyle(Color.palette.textMuted)
      Text(SignInModel.codeFieldLabel)
        .font(.subheadline.weight(.medium))
        .foregroundStyle(Color.palette.textPrimary)
        .accessibilityHidden(true)
      TextField(SignInModel.codePlaceholder, text: $codeText)
        .textContentType(.oneTimeCode)
        .keyboardType(.numberPad)
        .font(.title2.monospacedDigit())
        .multilineTextAlignment(.center)
        .focused($focus, equals: .code)
        .padding(.horizontal, 14)
        .frame(minHeight: 56)
        .background(Color.palette.card, in: .rect(cornerRadius: 12))
        .overlay(
          RoundedRectangle(cornerRadius: 12)
            .strokeBorder(model.codeMessage == nil ? Color.palette.border : Color.palette.danger))
        .accessibilityLabel(SignInModel.codeFieldLabel)
        .accessibilityHint("The 6-digit code, if the email Nett sent to \(email) shows one")
        .onChange(of: codeText) { _, typed in codeTyped(typed) }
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
      if model.showsVerifyButton {
        TimelineView(.periodic(from: .now, by: 1)) { context in
          Button {
            focus = nil
            Task { await model.verifyCode() }
          } label: {
            WorkingLabel(model.verifyLabel, systemImage: "arrow.right.circle", sizingTitle: SignInModel.verifyingTitle)
              .frame(maxWidth: .infinity)
          }
          .buttonStyle(.nettSecondary)
          .controlSize(.large)
          .buttonWork(.working(when: model.isVerifying))
          .disabled(!model.isVerifying && (!model.canVerify(at: context.date) || model.isBusy))
        }
      }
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
    focus = nil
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
