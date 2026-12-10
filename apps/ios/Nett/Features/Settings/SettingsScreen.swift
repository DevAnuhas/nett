import NettKit
import SwiftUI

/// Settings (web parity, apps/web/src/app/(app)/settings/**): profile, accounts, this iPhone
/// (text capture, lock, notifications), sign-in and access (passkeys, agents, activity), AI (once
/// the app API sends the switch), setup, Start over, Delete account, Sign out, About with help and
/// the legal pages (the web's order).
struct SettingsScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var form: ProfileFormModel?
  @State private var confirmSignOut = false

  private var gate: AppGateModel { shell.gate }

  var body: some View {
    PaletteList {
      profileSection
      moneySection
      phoneSection
      accessSection
      if let ai = gate.profile?.aiFields {
        aiSection(ai)
      }
      if gate.canReopenOnboarding {
        Section {
          Button("Finish setting up Nett") { Task { await gate.reopenOnboarding() } }
        } footer: {
          Text("Pick up the setup steps you skipped.")
        }
      }
      startOverSection
      deleteAccountSection
      signOutSection
      aboutSection
    }
    // Icon rows stack at accessibility sizes, so a one-word title never breaks mid-word.
    .labelStyle(.row)
    .navigationTitle("Settings")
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
        // Shows it is trying, and takes one tap at a time (UX audit, 9 Dec 2026).
        RetryButton { await gate.reloadProfile() }
      }
    } else {
      Section("Profile") {
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading your profile")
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
      if let profile = gate.profile {
        NavigationLink(value: AppRoute.trackFrom) {
          LabeledContent {
            Text(TrackFromText.rowValue(profile.trackFrom, today: Self.today(in: profile)))
          } label: {
            Label("Tracking from", systemImage: "calendar")
          }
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

  // MARK: AI

  /// The switch and what Nett remembers (docs/ai.md §7, §8). Shown only once the app API sends the
  /// switch (`ProfileView.aiFields`); memory is reachable with AI off (remembered splits still fill in).
  private func aiSection(_ fields: AIProfileFields) -> some View {
    Section {
      NavigationLink(value: AppRoute.aiSettings) {
        LabeledContent {
          Text(AISettingsModel.status(fields, isDemo: gate.isDemo).rawValue)
        } label: {
          Label(AISettingsModel.rowLabel, systemImage: "sparkles")
        }
      }
      NavigationLink(value: AppRoute.memory) {
        Label(MemorySettingsModel.title, systemImage: "brain")
      }
    } header: {
      Text(AISettingsModel.sectionTitle)
    } footer: {
      Text(AISettingsModel.sectionNote)
    }
  }

  // MARK: Start over, delete account, sign out, about

  private var startOverSection: some View {
    Section {
      NavigationLink(value: AppRoute.startOver) {
        // The same red as Sign out, title and icon (UX audit, 9 Dec 2026: two reds on one screen).
        Label("Start over", systemImage: "arrow.counterclockwise")
          .actionTone(.destructive)
      }
    } footer: {
      Text(gate.isDemo ? StartOverModel.demoNote : "Lists what is deleted and what is kept, then asks you to confirm.")
    }
  }

  private var deleteAccountSection: some View {
    Section {
      NavigationLink(value: AppRoute.deleteAccount) {
        Label("Delete account", systemImage: "person.crop.circle.badge.xmark")
          .actionTone(.destructive)
      }
    } footer: {
      Text(gate.isDemo ? DeleteAccountModel.demoNote : "Lists everything that goes, then asks you to confirm.")
    }
  }

  /// Today in the owner's time zone (the Tracking from row drops the year within this one).
  private static func today(in profile: ProfileView) -> LocalDate {
    LocalDate(containing: .now, in: TimeZone(identifier: profile.timeZone) ?? .current)
  }

  private var signOutSection: some View {
    Section {
      // The spinner takes the icon's place while it signs out: the row never reflows (trust rule 5).
      Button(role: .destructive) {
        confirmSignOut = true
      } label: {
        WorkingLabel("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
      }
      .actionTone(.destructive)
      .buttonWork(.working(when: gate.isSigningOut))
    } footer: {
      Text(gate.email.map { "Signed in as \($0)." } ?? "Signed in.")
    }
  }

  /// The version, then help and the legal pages (the web's LegalLinks at the end of its Settings),
  /// each opening in Safari.
  private var aboutSection: some View {
    Section("About") {
      LabeledContent("Version", value: AppVersion.version)
      LabeledContent("Build", value: AppVersion.build)
      ForEach(LegalLinks.all(webURL: shell.services.config.webURL)) { link in
        Link(destination: link.url) {
          HStack {
            Text(link.label).foregroundStyle(Color.palette.textPrimary)
            Spacer()
            Image(systemName: "arrow.up.right")
              .foregroundStyle(Color.palette.textMuted)
              .accessibilityHidden(true)
          }
        }
        .accessibilityHint("Opens in Safari")
      }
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
      // The method's own glyph: a lock for a passcode, never Face ID's (UX audit, 9 Dec 2026).
      Label("Lock with \(lock.method.name)", systemImage: AppLockOfferText.symbol(lock.method))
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
