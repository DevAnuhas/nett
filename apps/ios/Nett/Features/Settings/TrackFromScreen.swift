import NettKit
import SwiftUI

/// Settings → Tracking from: the first day Nett counts (the web's TrackFromForm, natively). The
/// line says what is counted, the picker offers any day up to today in the owner's time zone, and
/// "Count from 1 Nov" saves it. Nothing is written before that button.
struct TrackFromScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: TrackFromModel?

  var body: some View {
    Group {
      if let model {
        PaletteForm {
          Section {
            Text(model.line)
              .font(.headline)
              .foregroundStyle(Color.palette.textPrimary)
              .accessibilityAddTraits(.isHeader)
            TrackFromDayPicker(model: model)
            TrackFromSaveButton(model: model, prominent: true) { saved in shell.gate.update(profile: saved) }
          } footer: {
            TrackFromFootnote(model: model)
          }
        }
        .scrollContentBackground(.hidden)
        .sensoryFeedback(.success, trigger: model.saves)
      } else if let error = shell.gate.profileError {
        // Try again, not a dead end (UX audit, 9 Dec 2026).
        LoadFailedView(title: "Couldn't load your settings", systemImage: "calendar", message: error) {
          await shell.gate.reloadProfile()
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Tracking from")
    .background(Color.palette.page)
    .task(id: shell.gate.profile?.userId) { makeModel() }
    .onChange(of: shell.gate.profile) { _, fresh in
      if let fresh { model?.replace(with: fresh) }
    }
  }

  private func makeModel() {
    guard let profile = shell.gate.profile, model == nil else { return }
    let api = shell.services.api
    model = TrackFromModel(profile: profile, now: .now) { try await api.updateMe($0) }
  }
}

/// "Start counting from": any day up to today, shown in the owner's time zone (as the server
/// counts days), so no time zone can move the day picked.
struct TrackFromDayPicker: View {
  @Bindable var model: TrackFromModel

  var body: some View {
    DatePicker(
      TrackFromText.pickerLabel,
      selection: Binding(
        get: { model.selection.noon(in: model.timeZone) },
        set: { model.selection = LocalDate(containing: $0, in: model.timeZone) }),
      in: ...model.today.noon(in: model.timeZone),
      displayedComponents: .date
    )
    .environment(\.timeZone, model.timeZone)
    .disabled(model.isSaving)
  }
}

/// "Count from 1 Nov": the screen's one primary button in Settings; bordered in setup, where
/// Continue is the primary.
struct TrackFromSaveButton: View {
  let model: TrackFromModel
  let prominent: Bool
  let saved: (ProfileView) -> Void

  var body: some View {
    if prominent {
      PrimaryButton(model.saveTitle, systemImage: "calendar", work: .working(when: model.isSaving)) { save() }
        .disabled(!model.canSave)
    } else {
      Button {
        save()
      } label: {
        WorkingLabel(model.saveTitle, systemImage: "calendar").frame(maxWidth: .infinity)
      }
      .buttonStyle(.nettSecondary)
      .controlSize(.large)
      .buttonWork(.working(when: model.isSaving))
      .disabled(!model.canSave)
    }
  }

  private func save() {
    Task { if let profile = await model.saveSelection() { saved(profile) } }
  }
}

/// Why a save failed, else the web's explanation.
struct TrackFromFootnote: View {
  let model: TrackFromModel

  var body: some View {
    if let message = model.message {
      Text(message).foregroundStyle(Color.palette.danger)
    } else {
      Text(TrackFromText.explanation)
    }
  }
}

/// Setup's first step (the web's onboarding shows the same form there): the line names the day
/// Continue will save when none is set.
struct TrackFromCard: View {
  let model: TrackFromModel
  let saved: (ProfileView) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(model.line)
        .font(.headline)
        .foregroundStyle(Color.palette.textPrimary)
      TrackFromFootnote(model: model)
        .font(.footnote)
        .foregroundStyle(Color.palette.textMuted)
      TrackFromDayPicker(model: model)
      TrackFromSaveButton(model: model, prominent: false, saved: saved)
    }
    .padding(16)
    .background(Color.palette.card, in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.palette.border))
    .sensoryFeedback(.success, trigger: model.saves)
  }
}

#Preview("Tracking from") {
  let shell = ShellContext.preview()
  NavigationStack { TrackFromScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
}
#Preview("Tracking from, dark") {
  let shell = ShellContext.preview()
  NavigationStack { TrackFromScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Tracking from, large text") {
  let shell = ShellContext.preview()
  NavigationStack { TrackFromScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
