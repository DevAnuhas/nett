import NettKit
import SwiftUI

/// Settings (web parity, apps/web/src/app/(app)/settings/**): profile, accounts, this iPhone
/// (text capture, lock, notifications), sign-in and access (passkeys, agents, activity), setup,
/// Start over, Sign out, About.
struct SettingsScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var form: ProfileFormModel?
  @State private var confirmSignOut = false
  @State private var startOver = false

  private var gate: AppGateModel { shell.gate }

  var body: some View {
    List {
      profileSection
      moneySection
      phoneSection
      accessSection
      if gate.canReopenOnboarding {
        Section {
          Button("Finish setting up Nett") { Task { await gate.reopenOnboarding() } }
        } footer: {
          Text("Pick up the setup steps you skipped.")
        }
      }
      startOverSection
      signOutSection
      aboutSection
    }
    .navigationTitle("Settings")
    .scrollContentBackground(.hidden)
    .background(Color.palette.page)
    .refreshable { await gate.reloadProfile() }
    .task(id: gate.profile?.userId) { makeForm() }
    .onChange(of: gate.profile) { _, fresh in
      if let fresh { form?.replace(with: fresh) }
    }
    .confirmationDialog("Sign out of Nett?", isPresented: $confirmSignOut, titleVisibility: .visible) {
      Button("Sign out", role: .destructive) {
        Task { await gate.signOut() }
      }
    } message: {
      Text("This iPhone stops saving texts to Nett. Your other devices and agent tokens keep working.")
    }
    .nettSheet(isPresented: $startOver) {
      SafariView(url: shell.services.config.webURL.appending(path: "settings").withFragment("start-over"))
        .ignoresSafeArea()
        .privacyCover(shell.lock)
    }
  }

  private func makeForm() {
    guard let profile = gate.profile else {
      form = nil
      return
    }
    if form?.profile.userId != profile.userId {
      form = ProfileFormModel(profile: profile, api: shell.services.api)
    }
  }

  // MARK: Profile

  @ViewBuilder private var profileSection: some View {
    if let form {
      ProfileSection(form: form) { saved in gate.update(profile: saved) }
    } else if let error = gate.profileError {
      Section("Profile") {
        Text(error).foregroundStyle(Color.palette.textMuted)
        Button("Try again") { Task { await gate.reloadProfile() } }
      }
    } else {
      Section("Profile") {
        ProgressView().frame(maxWidth: .infinity)
      }
    }
  }

  // MARK: Money

  private var moneySection: some View {
    Section {
      NavigationLink(value: AppRoute.accounts) {
        Label("Accounts", systemImage: "building.columns")
      }
      NavigationLink(value: AppRoute.rules) {
        Label("Rules", systemImage: "checklist")
      }
      if let trackFrom = gate.profile?.trackFrom {
        LabeledContent {
          Text(TrackFromText.label(trackFrom))
        } label: {
          Label("Tracking from", systemImage: "calendar")
        }
      }
    } header: {
      Text("Your money")
    } footer: {
      Text("Bank accounts, cards and wallets Nett follows, and the rules it files by.")
    }
  }

  // MARK: This iPhone

  private var phoneSection: some View {
    Section {
      NavigationLink(value: AppRoute.textCapture) {
        Label("Text capture", systemImage: "message.badge.filled.fill")
      }
      AppLockRows(lock: shell.lock)
      NavigationLink(value: AppRoute.notifications) {
        Label("Notifications", systemImage: "bell.badge")
      }
    } header: {
      Text("This iPhone")
    } footer: {
      if let message = shell.lock.message {
        Text(message).foregroundStyle(Color.palette.danger)
      } else {
        Text(shell.lock.explanation)
      }
    }
  }

  // MARK: Access

  private var accessSection: some View {
    Section("Sign-in and access") {
      NavigationLink(value: AppRoute.passkeys) {
        Label("Passkeys", systemImage: "person.badge.key")
      }
      NavigationLink(value: AppRoute.devices) {
        Label("Devices", systemImage: "iphone.gen3")
      }
      NavigationLink(value: AppRoute.agents) {
        Label("Agents and tokens", systemImage: "cpu")
      }
      NavigationLink(value: AppRoute.activityLog) {
        Label("Activity log", systemImage: "clock.arrow.circlepath")
      }
    }
  }

  // MARK: Start over, sign out, about

  private var startOverSection: some View {
    Section {
      Button {
        startOver = true
      } label: {
        Label("Start over", systemImage: "arrow.counterclockwise")
      }
      .disabled(gate.isDemo)
    } footer: {
      Text(
        gate.isDemo
          ? "Not available in the demo."
          : "Opens Nett on the web, which lists what is deleted and kept and asks you to confirm. Sign in there if it asks."
      )
    }
  }

  private var signOutSection: some View {
    Section {
      Button(role: .destructive) {
        confirmSignOut = true
      } label: {
        HStack {
          Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
          if gate.isSigningOut {
            Spacer()
            ProgressView()
          }
        }
      }
      .actionTone(.destructive)
      .disabled(gate.isSigningOut)
    } footer: {
      Text(gate.email.map { "Signed in as \($0)." } ?? "Signed in.")
    }
  }

  private var aboutSection: some View {
    Section("About") {
      LabeledContent("Version", value: AppVersion.version)
      LabeledContent("Build", value: AppVersion.build)
    }
  }
}

/// Profile: name, base currency and time zone (shown), digest hour, cash count day.
private struct ProfileSection: View {
  @Bindable var form: ProfileFormModel
  let saved: (ProfileView) -> Void

  var body: some View {
    Section {
      // The visible "Name" label on the left, the editable name trailing (owner, 4 Dec).
      LabeledFieldRow("Name", text: $form.displayName, prompt: "Your name")
        .textContentType(.givenName)
        .submitLabel(.done)
      LabeledContent("Base currency", value: form.profile.baseCurrency)
      LabeledContent("Time zone", value: form.profile.timeZone.replacingOccurrences(of: "_", with: " "))
      Picker("Evening digest at", selection: $form.digestHour) {
        ForEach(ProfileFormModel.hours, id: \.value) { Text($0.label).tag($0.value) }
      }
      Picker("Cash count on", selection: $form.cashCheckWeekday) {
        ForEach(ProfileFormModel.weekdays, id: \.value) { Text($0.label).tag($0.value) }
      }
      PrimaryButton("Save profile", work: .working(when: form.isSaving)) {
        Task { if let profile = await form.save() { saved(profile) } }
      }
      .disabled(!form.hasChanges)
    } header: {
      Text("Profile")
    } footer: {
      if let problem = form.nameProblem ?? form.message {
        Text(problem).foregroundStyle(Color.palette.danger)
      } else {
        Text("Base currency and time zone are set on the web.")
      }
    }
    .sensoryFeedback(.success, trigger: form.saves)
  }
}

/// The lock toggle and, when it is on, how soon it asks again. With no passcode on the iPhone the
/// lock is off and the toggle can't be changed; the section's footer says why.
private struct AppLockRows: View {
  let lock: AppLockModel

  var body: some View {
    Toggle(
      isOn: Binding(get: { lock.isEnabled }, set: { on in Task { await lock.setEnabled(on) } })
    ) {
      Label("Lock with \(lock.method.name)", systemImage: lock.method == .touchID ? "touchid" : "faceid")
    }
    .disabled(lock.isAuthenticating || lock.method == .unavailable)
    if lock.isEnabled {
      Picker("Ask again", selection: Binding(get: { lock.settings.delay }, set: { lock.setDelay($0) })) {
        ForEach(AppLockDelay.allCases) { Text($0.label).tag($0) }
      }
    }
  }
}

/// The app's version and build from its Info.plist.
enum AppVersion {
  static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "–" }
  static var build: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "–" }
}

/// "1 Aug 2026" from the server's `YYYY-MM-DD`.
enum TrackFromText {
  static func label(_ day: String) -> String {
    guard let date = try? Date(day + "T12:00:00Z", strategy: .iso8601) else { return day }
    return date.formatted(.dateTime.day().month(.abbreviated).year().locale(Locale(identifier: "en_GB")))
  }
}

extension URL {
  /// This URL with `#fragment`.
  func withFragment(_ fragment: String) -> URL {
    var parts = URLComponents(url: self, resolvingAgainstBaseURL: false)
    parts?.fragment = fragment
    return parts?.url ?? self
  }
}

#Preview("Settings") {
  let shell = ShellContext.preview()
  NavigationStack { SettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
}
#Preview("Settings, dark") {
  let shell = ShellContext.preview()
  NavigationStack { SettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Settings, large text") {
  let shell = ShellContext.preview()
  NavigationStack { SettingsScreen() }
    .shellEnvironment(shell)
    .task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
