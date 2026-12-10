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
        // A centred notice with Try again, not bare text edge to edge (UX audit, 9 Dec 2026).
        LoadFailedView(title: AISettingsModel.sectionTitle, systemImage: "sparkles", message: AISettingsModel.unavailable) {
          await gate.reloadProfile()
        }
      } else if let error = gate.profileError {
        LoadFailedView(title: "Couldn't load your settings", message: error) { await gate.reloadProfile() }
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
      guard fresh != nil else {
        model = nil
        return
      }
      Task { await makeModel() }
    }
  }

  private func makeModel() async {
    guard let session = await gate.activeSession(), let profile = gate.profile, profile.userId == session.userId,
      let fields = profile.aiFields
    else {
      model = nil
      return
    }
    if let model, model.session == session {
      model.replace(with: fields)
    } else {
      model = AISettingsModel(api: shell.services.api, fields: fields, isDemo: profile.isDemo, session: session)
    }
  }

  private func content(_ model: AISettingsModel) -> some View {
    let dates = SettingsDates(now: Date())
    return PaletteList {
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
            ProgressView().padding(.leading, 8).accessibilityLabel("Saving")
          }
        }
        if model.status == .needsAgreement, model.offersAgree {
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
            RowChevron()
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

  private var disclosure: AIDisclosure { model.disclosure }

  var body: some View {
    NavigationStack {
      PaletteList {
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
      .navigationTitle(disclosure.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        // "Not now" declines, in the leading cancel slot; once agreed the sheet is for reading, and
        // "Done" closes it from the trailing side (UX audit, 9 Dec 2026: it sat in the cancel slot).
        if model.offersAgree {
          ToolbarItem(placement: .cancellationAction) {
            Button(AISettingsModel.notNowLabel) { model.closeDisclosure() }
              .disabled(model.isAgreeing)
          }
        } else {
          ToolbarItem(placement: .topBarTrailing) {
            Button(AISettingsModel.doneLabel) { model.closeDisclosure() }
          }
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
