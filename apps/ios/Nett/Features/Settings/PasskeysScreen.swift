import AuthenticationServices
import NettKit
import SwiftUI

/// Settings → Passkeys (the web's PasskeysSection): list, rename, remove (confirmed), add.
struct PasskeysScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.authorizationController) private var authorizationController
  @State private var model: PasskeysModel?
  @State private var removing: PasskeyInfo?
  @State private var renaming: PasskeyInfo?
  @State private var newName = ""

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
    List {
      Section {
        if let items = model.items {
          ForEach(items) { passkey in row(passkey, model: model) }
          if items.isEmpty {
            Text("No passkeys yet.").foregroundStyle(Color.palette.textMuted)
          }
        } else if model.isLoading {
          ProgressView().frame(maxWidth: .infinity)
        }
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
          Button {
            let sheets = PasskeySheets(controller: authorizationController)
            Task { await model.add(present: sheets.register) }
          } label: {
            HStack {
              if model.isAdding { ProgressView() } else { Image(systemName: "person.badge.key.fill") }
              Text("Add a passkey")
            }
            .frame(maxWidth: .infinity)
          }
          .buttonStyle(.borderedProminent)
          .disabled(model.isAdding)
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .sensoryFeedback(.success, trigger: model.writes)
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

  private func row(_ passkey: PasskeyInfo, model: PasskeysModel) -> some View {
    let name = PasskeysModel.name(passkey)
    let detail = PasskeysModel.detail(passkey, dates: SettingsDates(now: Date()))
    return HStack {
      VStack(alignment: .leading, spacing: 2) {
        Text(name).foregroundStyle(Color.palette.textPrimary)
        Text(detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      Spacer()
      if model.working.contains(passkey.id) { ProgressView() }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(name)
    .accessibilityValue(detail)
    .swipeActions {
      Button("Remove", role: .destructive) { removing = passkey }
      Button("Rename") { startRename(passkey) }
    }
    .contextMenu {
      Button("Rename", systemImage: "pencil") { startRename(passkey) }
      Button("Remove", systemImage: "trash", role: .destructive) { removing = passkey }
    }
    .accessibilityAction(named: "Rename") { startRename(passkey) }
    .accessibilityAction(named: "Remove") { removing = passkey }
  }

  private func startRename(_ passkey: PasskeyInfo) {
    newName = passkey.friendlyName ?? ""
    renaming = passkey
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
