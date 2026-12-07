import NettKit
import SwiftUI

/// Settings → AI (docs/ai.md §8): the switch, "How Nett uses AI", and when the person agreed.
/// Turning AI on without agreement to the current disclosure opens the disclosure first; nothing
/// changes until "Agree and turn on". Words and layout are proposed for the owner
/// (DECISIONS-FOR-OWNER, "Proposed in the build").
struct AISettingsScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: AISettingsModel?

  private var gate: AppGateModel { shell.gate }

  var body: some View {
    Group {
      if let model {
        content(model)
      } else if gate.profile != nil {
        // Settings shows the row only when the app API sends the switch; a stray link lands here.
        Text(AISettingsModel.unavailable)
          .foregroundStyle(Color.palette.textMuted)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle(AISettingsModel.sectionTitle)
    .background(Color.palette.page)
    .task(id: gate.profile?.userId) {
      await makeModel()
      // The server's state may have moved on since sign-in (a new disclosure, another device).
      await gate.reloadProfile()
    }
    .onChange(of: gate.profile?.aiFields) { _, fresh in
      guard let fresh else { return }
      // The fields can first arrive while the screen is open.
      if let model { model.replace(with: fresh) } else { Task { await makeModel() } }
    }
  }

  private func makeModel() async {
    guard let session = await gate.activeSession(), let profile = gate.profile, profile.userId == session.userId,
      let fields = profile.aiFields
    else {
      model = nil
      return
    }
    if model?.session != session {
      model = AISettingsModel(api: shell.services.api, fields: fields, isDemo: profile.isDemo, session: session)
    }
  }

  private func content(_ model: AISettingsModel) -> some View {
    let dates = SettingsDates(now: Date())
    return List {
      Section {
        HStack {
          Toggle(
            isOn: Binding(
              get: { model.switchIsOn },
              set: { on in
                Task { if let saved = await model.setEnabled(on) { await gate.updateAIProfile(saved, session: model.session) } }
              })
          ) {
            Label(AISettingsModel.switchLabel, systemImage: "sparkles")
          }
          .disabled(!model.canChange)
          if model.phase == .saving {
            ProgressView().padding(.leading, 8)
          }
        }
        if model.status == .needsAgreement, model.showsCurrentDisclosure {
          Button(AISettingsModel.readAndAgreeLabel) { model.showDisclosure() }
            .disabled(!model.canChange)
        }
      } footer: {
        if let problem = model.problem, !model.isDisclosing {
          Text(problem).foregroundStyle(Color.palette.danger)
        } else if model.isDemo {
          Text(AISettingsModel.demoNote)
        } else if model.needsUpdate {
          Text(AISettingsModel.updateNeeded)
        } else if model.status == .needsAgreement {
          Text(AISettingsModel.needsAgreement)
        } else {
          Text(AISettingsModel.switchNote)
        }
      }
      Section {
        Button {
          model.showDisclosure()
        } label: {
          HStack {
            Label(AISettingsModel.disclosureLabel, systemImage: "doc.text")
              .foregroundStyle(Color.palette.textPrimary)
            Spacer()
            Image(systemName: "chevron.right")
              .font(.footnote.weight(.semibold))
              .foregroundStyle(Color.palette.textMuted)
              .accessibilityHidden(true)
          }
        }
        .disabled(model.phase != .idle)
        if let day = model.agreedDay(dates: dates) {
          LabeledContent(AISettingsModel.agreedLabel, value: day)
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await gate.reloadProfile() }
    .sensoryFeedback(.success, trigger: model.saves)
    .nettSheet(isPresented: Binding(get: { model.isDisclosing }, set: { if !$0 { model.closeDisclosure() } })) {
      AIDisclosureSheet(model: model) { saved in
        Task { await gate.updateAIProfile(saved, session: model.session) }
      }
        .privacyCover(shell.lock)
    }
  }
}

/// "How Nett uses AI": the disclosure as core words it (`AIDisclosure.current`). Before the person
/// has agreed to this version it ends with "Agree and turn on" and "Not now"; once agreed it is for
/// reading, with Done. It can't be swiped away while Agree saves.
struct AIDisclosureSheet: View {
  @Bindable var model: AISettingsModel
  let saved: (ProfileView) -> Void

  private let disclosure = AIDisclosure.current

  var body: some View {
    NavigationStack {
      List {
        if !model.showsCurrentDisclosure {
          Section {
            Label(AISettingsModel.olderText, systemImage: "exclamationmark.circle")
              .foregroundStyle(Color.palette.textPrimary)
          }
        }
        Section {
          Text(disclosure.intro).foregroundStyle(Color.palette.textPrimary)
        }
        bullets(disclosure.sentHeading, disclosure.sent, systemImage: "arrow.up.right")
        bullets(disclosure.neverSentHeading, disclosure.neverSent, systemImage: "lock")
        Section {
          Text(disclosure.control).foregroundStyle(Color.palette.textPrimary)
        } footer: {
          if let problem = model.problem {
            Text(problem).foregroundStyle(Color.palette.danger)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
      .navigationTitle(disclosure.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(model.offersAgree ? AISettingsModel.notNowLabel : AISettingsModel.doneLabel) {
            model.closeDisclosure()
          }
          .disabled(model.isAgreeing)
        }
      }
      .safeAreaInset(edge: .bottom) {
        if model.offersAgree {
          PrimaryButton(AISettingsModel.agreeLabel, systemImage: "checkmark", work: .working(when: model.isAgreeing)) {
            Task { if let profile = await model.agree() { saved(profile) } }
          }
          .disabled(model.isAgreeing)
          .padding(.horizontal)
          .padding(.vertical, 12)
          .background(Color.palette.page)
        }
      }
    }
    .interactiveDismissDisabled(model.isAgreeing)
  }

  private func bullets(_ heading: String, _ lines: [String], systemImage: String) -> some View {
    Section {
      ForEach(lines, id: \.self) { line in
        Label {
          Text(line).foregroundStyle(Color.palette.textPrimary)
        } icon: {
          Image(systemName: systemImage).foregroundStyle(Color.palette.textMuted)
        }
      }
    } header: {
      Text(heading).textCase(nil)
    }
  }
}

#Preview("AI settings") {
  let shell = ShellContext.preview()
  NavigationStack { AISettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
}
#Preview("AI settings, dark") {
  let shell = ShellContext.preview()
  NavigationStack { AISettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("AI settings, large text") {
  let shell = ShellContext.preview()
  NavigationStack { AISettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
