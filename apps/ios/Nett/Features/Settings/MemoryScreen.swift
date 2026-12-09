import NettKit
import SwiftUI

/// Settings → What Nett remembers (docs/ai.md §7): the facts, newest first. Edit opens a sheet for
/// the words and the split; Forget asks first, naming the consequence. Words and layout are
/// proposed for the owner (DECISIONS-FOR-OWNER, "Proposed in the build").
struct MemoryScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: MemorySettingsModel?
  @State private var editing: MemoryFact?
  @State private var forgetting: MemoryFact?
  /// After a delete: the next fact, else the heading (owner, 4 Dec 2026).
  @AccessibilityFocusState private var focus: RemovalFocus<String>?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle(MemorySettingsModel.title)
    .background(Color.palette.page)
    .task {
      if model == nil { model = MemorySettingsModel(api: shell.services.api) }
      await model?.load()
    }
  }

  private func content(_ model: MemorySettingsModel) -> some View {
    let today = LocalDate(containing: .now, in: .current)
    let aiOff = MemorySettingsModel.showsOffNote(shell.gate.profile?.aiFields, isDemo: shell.gate.isDemo)
    return PaletteList {
      Section {
        if !model.hasLoaded, model.isLoading {
          ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading")
        } else if model.hasLoaded, model.facts.isEmpty {
          Text(MemorySettingsModel.empty).foregroundStyle(Color.palette.textMuted)
        }
        ForEach(model.facts) { fact in
          MemoryFactRow(fact: fact, today: today, busy: model.deleting.contains(fact.id)) {
            editing = fact
          } forget: {
            forgetting = fact
          }
          .accessibilityFocused($focus, equals: .item(fact.id))
        }
      } header: {
        Text(MemorySettingsModel.heading).accessibilityFocused($focus, equals: .heading)
      } footer: {
        if let error = model.loadError ?? model.actionError {
          Text(error).foregroundStyle(Color.palette.danger)
        } else {
          VStack(alignment: .leading, spacing: 4) {
            Text(MemorySettingsModel.intro)
            if aiOff { Text(MemorySettingsModel.offNote) }
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .sensoryFeedback(.success, trigger: model.writes)
    .onChange(of: model.focusAfterDelete) { _, request in
      if let request { focus = request.target }
    }
    .confirmationDialog(
      MemorySettingsModel.Confirm.title,
      isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }),
      titleVisibility: .visible, presenting: forgetting
    ) { fact in
      Button(MemorySettingsModel.Confirm.button, role: .destructive) { Task { await model.delete(fact) } }
    } message: { _ in
      Text(MemorySettingsModel.Confirm.message)
    }
    .nettSheet(item: $editing) { fact in
      MemoryEditSheet(model: MemoryEditModel(api: shell.services.api, fact: fact)) { saved in
        model.replace(saved)
      } gone: { id, message in
        model.removeGone(id: id, message: message)
      }
      .privacyCover(shell.lock)
    }
  }
}

/// A fact: its words, where it came from, and the split it fills in; Edit and Forget as visible
/// buttons (row actions look tappable), mirrored by swipe, menu and VoiceOver. The buttons stack
/// when they can't share a line (`RowActions`; UX audit, 9 Dec 2026).
private struct MemoryFactRow: View {
  let fact: MemoryFact
  let today: LocalDate
  let busy: Bool
  let edit: () -> Void
  let forget: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      VStack(alignment: .leading, spacing: 4) {
        Text(fact.fact).foregroundStyle(Color.palette.textPrimary)
        if let split = MemorySettingsModel.splitLine(fact) {
          Text(split).font(.footnote).foregroundStyle(Color.palette.textPrimary)
        }
        Text(MemorySettingsModel.sourceLine(fact, today: today))
          .font(.footnote)
          .foregroundStyle(Color.palette.textMuted)
      }
      .accessibilityElement(children: .combine)
      RowActions {
        Button("Edit", systemImage: "pencil", action: edit)
          .buttonStyle(.nettSecondary)
          .frame(minHeight: 44)
        // The spinner takes the icon's place: the button keeps its size (owner rule).
        Button(role: .destructive, action: forget) {
          WorkingLabel("Forget", systemImage: "trash")
        }
        .actionTone(.destructive)
        .buttonStyle(.nettSecondary)
        .buttonWork(.working(when: busy))
        .disabled(busy)
        .frame(minHeight: 44)
      }
    }
    .padding(.vertical, 4)
    .swipeActions {
      Button("Forget", role: .destructive, action: forget)
      Button("Edit", action: edit).tint(Color.palette.swipeAccent)
    }
    .contextMenu {
      Button("Edit", systemImage: "pencil", action: edit)
      Button("Forget", systemImage: "trash", role: .destructive, action: forget)
    }
    .accessibilityAction(named: Text("Edit"), edit)
    .accessibilityAction(named: Text("Forget"), forget)
  }
}

/// Editing one fact: the words, what the person first wrote (never edited), and "Stop filling in
/// this split" after a confirmation. Save sits in a bottom footer and names its outcome.
private struct MemoryEditSheet: View {
  @State var model: MemoryEditModel
  let saved: (MemoryFact) -> Void
  /// Forgotten elsewhere: the list drops it, and the sheet closes.
  let gone: (String, String?) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var confirmingClear = false

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          TextField(MemoryEditModel.wordsLabel, text: $model.text, axis: .vertical)
            .lineLimit(2...6)
            .foregroundStyle(Color.palette.textPrimary)
            .accessibilityLabel(MemoryEditModel.wordsLabel)
            .disabled(model.isBusy)
        } header: {
          Text(MemoryEditModel.wordsLabel).textCase(nil)
        } footer: {
          if model.isTooLong {
            Text(MemoryEditModel.tooLong).foregroundStyle(Color.palette.danger)
          } else if let problem = model.problem {
            Text(problem).foregroundStyle(Color.palette.danger)
          }
        }
        Section(MemoryEditModel.youWrote) {
          Text(model.fact.originalWords).foregroundStyle(Color.palette.textMuted)
        }
        if let split = MemorySettingsModel.splitLine(model.fact) {
          Section {
            Text(split).foregroundStyle(Color.palette.textPrimary)
            Button(role: .destructive) {
              confirmingClear = true
            } label: {
              WorkingLabel(MemoryEditModel.clearSplitLabel, systemImage: "xmark.circle")
            }
            .actionTone(.destructive)
            .buttonWork(.working(when: model.isClearingSplit))
            .disabled(!model.canClearSplit)
          } footer: {
            Text(MemoryEditModel.clearSplitNote)
          }
        }
      }
      .safeAreaInset(edge: .bottom) {
        PrimaryButton(MemoryEditModel.saveLabel, systemImage: "checkmark", work: .working(when: model.isSaving)) {
          Task {
            if let fact = await model.save() {
              saved(fact)
              dismiss()
            }
          }
        }
        .controlSize(.large)
        .disabled(!model.canSave)
        .padding(.horizontal)
        .padding(.vertical, 12)
        .background(Color.palette.page)
      }
      .navigationTitle(MemoryEditModel.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(model.isBusy)
        }
      }
      .confirmationDialog(
        MemoryEditModel.ClearSplitConfirm.title, isPresented: $confirmingClear, titleVisibility: .visible
      ) {
        Button(MemoryEditModel.ClearSplitConfirm.button, role: .destructive) {
          Task { if let fact = await model.clearSplit() { saved(fact) } }
        }
      } message: {
        Text(MemoryEditModel.ClearSplitConfirm.message)
      }
    }
    .interactiveDismissDisabled(model.isBusy)
    .onChange(of: model.isGone) { _, isGone in
      guard isGone else { return }
      gone(model.fact.id, model.problem)
      dismiss()
    }
  }
}

#Preview("What Nett remembers") {
  let api = MockNettAPI.preview()
  NavigationStack { MemoryScreen() }
    .shellEnvironment(.preview(api: api))
    .task { await api.seedMemory(SampleData.memoryFacts) }
}
#Preview("What Nett remembers, dark") {
  let api = MockNettAPI.preview()
  NavigationStack { MemoryScreen() }
    .shellEnvironment(.preview(api: api))
    .task { await api.seedMemory(SampleData.memoryFacts) }
    .preferredColorScheme(.dark)
}
#Preview("What Nett remembers, large text") {
  let api = MockNettAPI.preview()
  NavigationStack { MemoryScreen() }
    .shellEnvironment(.preview(api: api))
    .task { await api.seedMemory(SampleData.memoryFacts) }
    .dynamicTypeSize(.accessibility3)
}
#Preview("What Nett remembers, empty") {
  NavigationStack { MemoryScreen() }.shellEnvironment(.preview())
}
