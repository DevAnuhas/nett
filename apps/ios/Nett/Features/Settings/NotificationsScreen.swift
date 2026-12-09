import NettKit
import SwiftUI
import UIKit

/// Settings → Notifications (§8): permission is asked only here, never at launch; the threshold
/// for instant alerts is the web's profile field.
struct NotificationsScreen: View {
  @Environment(ShellContext.self) private var shell
  @Environment(\.openURL) private var openURL
  @State private var model: NotificationsModel?
  /// The threshold's number pad has no return key: Done above it puts it away.
  @FocusState private var focus: ThresholdSection.Field?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else if let error = shell.gate.profileError {
        ContentUnavailableView("Notifications", systemImage: "bell.slash", description: Text(error))
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Notifications")
    .background(Color.palette.page)
    .task(id: shell.gate.profile?.userId) {
      guard let profile = shell.gate.profile else { return }
      if model == nil {
        model = NotificationsModel(
          profile: profile, api: shell.services.api, permissions: shell.permissions,
          registerForRemote: { UIApplication.shared.registerForRemoteNotifications() })
      }
      await model?.refresh()
    }
  }

  private func content(_ model: NotificationsModel) -> some View {
    PaletteForm {
      Section {
        permissionRow(model)
      } header: {
        Text("Alerts on this iPhone")
      } footer: {
        Text("\(model.explanation) Alerts reach this iPhone once Nett turns them on for the app.")
      }
      ThresholdSection(model: model, focus: $focus) { saved in shell.gate.update(profile: saved) }
    }
    .scrollContentBackground(.hidden)
    .keyboardFieldBar($focus, order: [.threshold])
  }

  @ViewBuilder private func permissionRow(_ model: NotificationsModel) -> some View {
    switch model.permission {
    case nil:
      ProgressView().frame(maxWidth: .infinity)
    case .notDetermined?:
      PrimaryButton("Allow notifications", systemImage: "bell.badge", work: .working(when: model.isRequesting)) {
        Task { await model.allow() }
      }
    case .denied?:
      Button {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
      } label: {
        Label("Open the iPhone's Settings", systemImage: "gear")
      }
    case .allowed?:
      Label {
        Text("Notifications are allowed")
      } icon: {
        Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.palette.moneyIn)
      }
    }
  }
}

/// "Alert me at once from" (whole rupees) and its own save.
private struct ThresholdSection: View {
  /// The section's one text field, bound to the screen's focus (the screen draws the keyboard bar).
  enum Field: Hashable {
    case threshold
  }

  @Bindable var model: NotificationsModel
  let focus: FocusState<Field?>.Binding
  let saved: (ProfileView) -> Void

  var body: some View {
    Section {
      HStack {
        Text(MoneyFormatter.prefix(model.currency).trimmingCharacters(in: .whitespaces))
          .foregroundStyle(Color.palette.textMuted)
        TextField("5,000", text: $model.thresholdText)
          .keyboardType(.numberPad)
          .monospacedDigit()
          .focused(focus, equals: .threshold)
          .accessibilityLabel(NotificationsModel.thresholdLabel)
      }
      Button {
        Task { if let profile = await model.saveThreshold() { saved(profile) } }
      } label: {
        WorkingLabel("Save threshold").frame(maxWidth: .infinity)
      }
      .buttonStyle(.nettSecondary)
      .buttonWork(.working(when: model.isSaving))
      .disabled(!model.hasChanges)
    } header: {
      Text(NotificationsModel.thresholdLabel)
    } footer: {
      if let message = model.message {
        Text(message).foregroundStyle(Color.palette.danger)
      } else {
        Text(NotificationsModel.thresholdHint)
      }
    }
    .sensoryFeedback(.success, trigger: model.saves)
  }
}

#Preview("Notifications") {
  let shell = ShellContext.preview()
  NavigationStack { NotificationsScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
}
#Preview("Notifications, dark") {
  let shell = ShellContext.preview()
  NavigationStack { NotificationsScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Notifications, large text") {
  let shell = ShellContext.preview()
  NavigationStack { NotificationsScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
