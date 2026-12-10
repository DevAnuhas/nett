import AuthenticationServices
import NettKit
import SwiftUI

/// Settings → Passkeys (the web's PasskeysSection): list, rename, remove (confirmed), add. Rename and
/// Remove are visible buttons on each row, mirrored by swipe, menu and VoiceOver (UX audit, 9 Dec 2026).
struct PasskeysScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.authorizationController) private var authorizationController
  @State private var model: PasskeysModel?
  @State private var removing: PasskeyInfo?
  @State private var renaming: PasskeyInfo?
  @State private var newName = ""
  /// After a removal: the next passkey, else the heading (owner, 4 Dec 2026; UX audit, 9 Dec 2026).
  @AccessibilityFocusState private var focus: RemovalFocus<String>?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Passkeys")
    .background(Color.palette.page)
    .task {
      if model == nil { model = PasskeysModel(account: shell.passkeys, isDemo: shell.gate.isDemo) }
      await model?.load()
    }
  }

  private func content(_ model: PasskeysModel) -> some View {
    PaletteList {
      Section {
        if let items = model.items {
          ForEach(items) { passkey in
            PasskeyRow(
              passkey: passkey, renaming: model.renaming.contains(passkey.id),
              removing: model.removing.contains(passkey.id), busy: model.working.contains(passkey.id)
            ) {
              startRename(passkey)
            } remove: {
              removing = passkey
            }
            .accessibilityFocused($focus, equals: .item(passkey.id))
          }
          if items.isEmpty {
            Text("No passkeys yet.").foregroundStyle(Color.palette.textMuted)
          }
        } else if model.isLoading {
          ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading passkeys")
        }
      } header: {
        Text(PasskeysModel.heading).accessibilityFocused($focus, equals: .heading)
      } footer: {
        if let error = model.error {
          Text(error).foregroundStyle(Color.palette.danger)
        } else if let note = model.demoNote {
          Text(note)
        } else {
          Text(PasskeysModel.intro)
        }
      }

      if model.canAdd {
        Section {
          PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill", work: .working(when: model.isAdding)) {
            let sheets = PasskeySheets(controller: authorizationController)
            Task { await model.add(present: sheets.register) }
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .sensoryFeedback(.success, trigger: model.writes)
    .onChange(of: model.focusAfterRemove) { _, request in
      if let request { focus = request.target }
    }
    .confirmationDialog(
      PasskeysModel.removeTitle, isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { passkey in
      Button("Remove \(PasskeysModel.name(passkey))", role: .destructive) {
        Task { await model.remove(passkey) }
      }
    } message: { _ in
      Text(PasskeysModel.removeMessage)
    }
    .alert(
      "Rename passkey", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }),
      presenting: renaming
    ) { passkey in
      TextField("Name", text: $newName)
      Button("Save") { Task { await model.rename(passkey, to: newName) } }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("Up to 120 characters.")
    }
  }

  private func startRename(_ passkey: PasskeyInfo) {
    newName = passkey.friendlyName ?? ""
    renaming = passkey
  }
}

/// A passkey: its name and when it was added and used, then Rename and Remove as visible buttons
/// (row actions look tappable), mirrored by swipe, menu and VoiceOver. The button that is working
/// shows it in its icon's place; both wait while either runs (trust rule 5).
private struct PasskeyRow: View {
  let passkey: PasskeyInfo
  let renaming: Bool
  let removing: Bool
  let busy: Bool
  let rename: () -> Void
  let remove: () -> Void

  var body: some View {
    let name = PasskeysModel.name(passkey)
    let detail = PasskeysModel.detail(passkey, dates: SettingsDates(now: Date()))
    VStack(alignment: .leading, spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        Text(name).foregroundStyle(Color.palette.textPrimary)
        Text(detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(name)
      .accessibilityValue(detail)
      RowActions {
        Button(action: rename) {
          WorkingLabel("Rename", systemImage: "pencil")
        }
        .buttonStyle(.nettSecondary)
        .buttonWork(.working(when: renaming))
        .disabled(busy)
        .frame(minHeight: ControlSpacing.minimumTarget)
        Button(role: .destructive, action: remove) {
          WorkingLabel("Remove", systemImage: "trash")
        }
        .actionTone(.destructive)
        .buttonStyle(.nettSecondary)
        .buttonWork(.working(when: removing))
        .disabled(busy)
        .frame(minHeight: ControlSpacing.minimumTarget)
      }
    }
    .padding(.vertical, 4)
    .swipeActions {
      Button("Remove", role: .destructive, action: remove)
      Button("Rename", action: rename).tint(Color.palette.swipeAccent)
    }
    .contextMenu {
      Button("Rename", systemImage: "pencil", action: rename)
      Button("Remove", systemImage: "trash", role: .destructive, action: remove)
    }
    .accessibilityAction(named: Text("Rename"), rename)
    .accessibilityAction(named: Text("Remove"), remove)
  }
}

#Preview("Passkeys") {
  NavigationStack { PasskeysScreen() }.shellEnvironment(.preview())
}
#Preview("Passkeys, dark") {
  NavigationStack { PasskeysScreen() }.shellEnvironment(.preview()).preferredColorScheme(.dark)
}
#Preview("Passkeys, large text") {
  NavigationStack { PasskeysScreen() }.shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
