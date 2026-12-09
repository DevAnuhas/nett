import NettKit
import SwiftUI
import UniformTypeIdentifiers
import UIKit

/// Settings → Agents and tokens (the web's AgentsSection): the MCP URL, agent tokens (create with
/// name, scope and expiry; the token shown once; revoke confirmed) and connected apps (disconnect
/// confirmed). Revoke and Disconnect are visible buttons on their rows (UX audit, 9 Dec 2026).
struct AgentsScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: AgentsModel?
  @State private var revokingToken: AgentTokenView?
  @State private var revokingGrant: OAuthGrantView?
  /// After a revoke or disconnect: the next item, else the heading (owner, 4 Dec 2026).
  @AccessibilityFocusState private var focus: AgentsModel.Focus?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Agents and tokens")
    .background(Color.palette.page)
    .task {
      if model == nil {
        model = AgentsModel(
          api: shell.services.api, supabaseURL: shell.services.config.supabaseURL, isDemo: shell.gate.isDemo)
      }
      await model?.load()
    }
  }

  private func content(_ model: AgentsModel) -> some View {
    let dates = SettingsDates(now: Date())
    return PaletteList {
      Section {
        CopyRow(label: "MCP server URL", value: model.mcpURL.absoluteString, copyLabel: "Copy URL")
          .accessibilityFocused($focus, equals: .mcpURL)
      } footer: {
        Text(AgentsModel.intro)
      }

      if let created = model.created {
        CreatedTokenSection(model: model, created: created)
      }

      if model.showsTokensSection {
        Section {
          if !model.hasLoaded, model.isLoading {
            ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading agent tokens")
          }
          ForEach(model.tokens) { token in
            AccessRow(name: token.name, scope: token.scope, line: AgentsModel.tokenLine(token, dates: dates))
              .accessibilityFocused($focus, equals: .token(token.id))
              .removableRow("Revoke", busy: model.revoking.contains(token.id)) { revokingToken = token }
          }
        } header: {
          // Only over tokens, as on the web (UX audit, 9 Dec 2026: it stood over nothing).
          if model.showsTokensHeading {
            Text("Agent tokens").accessibilityFocused($focus, equals: .tokensHeading)
          }
        } footer: {
          if let error = model.loadError ?? model.actionError {
            Text(error).foregroundStyle(Color.palette.danger)
          } else if let note = model.demoNote {
            Text(note)
          }
        }
      }

      if model.canCreate, model.created == nil {
        CreateTokenSection(model: model, focus: $focus)
      }

      if !model.grants.isEmpty {
        Section {
          ForEach(model.grants) { grant in
            AccessRow(
              name: AgentsModel.grantName(grant), scope: grant.scope,
              line: AgentsModel.usedLine(grant.lastUsedAt, dates: dates)
            )
            .accessibilityFocused($focus, equals: .grant(grant.id))
            .removableRow("Disconnect", busy: model.revoking.contains(grant.id)) { revokingGrant = grant }
          }
        } header: {
          Text("Connected apps").accessibilityFocused($focus, equals: .appsHeading)
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .onChange(of: model.focusAfterRevoke) { _, request in
      if let request { focus = request.target }
    }
    .sensoryFeedback(.success, trigger: model.writes)
    .confirmationDialog(
      AgentsModel.Confirm.tokenTitle,
      isPresented: Binding(get: { revokingToken != nil }, set: { if !$0 { revokingToken = nil } }),
      titleVisibility: .visible, presenting: revokingToken
    ) { token in
      Button("Revoke \(token.name)", role: .destructive) { Task { await model.revoke(token: token) } }
    } message: { _ in
      Text(AgentsModel.Confirm.tokenMessage)
    }
    .confirmationDialog(
      AgentsModel.Confirm.grantTitle,
      isPresented: Binding(get: { revokingGrant != nil }, set: { if !$0 { revokingGrant = nil } }),
      titleVisibility: .visible, presenting: revokingGrant
    ) { grant in
      Button("Disconnect \(AgentsModel.grantName(grant))", role: .destructive) {
        Task { await model.revoke(grant: grant) }
      }
    } message: { _ in
      Text(AgentsModel.Confirm.grantMessage)
    }
  }
}

/// A token or a connected app: name, scope, when it was used. One VoiceOver element; its action
/// (Revoke, Disconnect) is the row's own button (`removableRow`).
private struct AccessRow: View {
  let name: String
  let scope: TokenScope
  let line: String

  var body: some View {
    VStack(alignment: .leading, spacing: ControlSpacing.extraSmall) {
      StatusTaggedTitle(title: name, status: scope.label)
      Text(line).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(name), \(scope.label)")
    .accessibilityValue(line)
  }
}

/// The new token, once: copy it now. "Hide the token" says what it does, and asks first when the
/// token was never copied: it can't be shown again (UX audit, 9 Dec 2026; it read "Done").
private struct CreatedTokenSection: View {
  let model: AgentsModel
  let created: CreatedSecret<AgentTokenView>
  @State private var confirmingHide = false

  var body: some View {
    Section {
      CopyRow(label: "Agent token", value: created.token, copyLabel: "Copy token", secret: true) { model.noteCopied() }
      if let command = model.claudeCommand {
        CopyRow(label: "Add it to Claude Code", value: command, copyLabel: "Copy command") { model.noteCopied() }
      }
      Button(AgentsModel.hideLabel) {
        if model.hideNeedsConfirmation {
          confirmingHide = true
        } else {
          model.dismissCreated()
        }
      }
      .frame(maxWidth: .infinity, minHeight: ControlSpacing.minimumTarget)
      .confirmationDialog(AgentsModel.HideConfirm.title, isPresented: $confirmingHide, titleVisibility: .visible) {
        Button(AgentsModel.HideConfirm.button, role: .destructive) { model.dismissCreated() }
      } message: {
        Text(AgentsModel.HideConfirm.message)
      }
    } header: {
      Text("\(created.item.name) · \(created.item.scope.label)")
    } footer: {
      Label {
        Text("\(AgentsModel.shownOnce) \(AgentsModel.copyWarning)")
      } icon: {
        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.palette.warning)
      }
    }
  }
}

/// Name, what it can do, when it stops; "Create token". The name has its label beside it (UX audit,
/// 9 Dec 2026), and its return key reads Done: it is the section's only text field.
private struct CreateTokenSection: View {
  @Bindable var model: AgentsModel
  let focus: AccessibilityFocusState<AgentsModel.Focus?>.Binding
  @FocusState private var editing: Field?

  private enum Field: Hashable {
    case name
  }

  var body: some View {
    Section {
      LabeledFieldRow("Name") {
        TextField("Name", text: $model.newName, prompt: Text("Like Claude Code"))
          .textInputAutocapitalization(.words)
          .chainedField($editing, .name, order: [.name])
      }
      Picker("What it can do", selection: $model.newScope) {
        ForEach(TokenScope.known, id: \.self) { scope in
          VStack(alignment: .leading) {
            Text(scope.label)
            Text(scope.explanation).font(.footnote).foregroundStyle(Color.palette.textMuted)
          }
          .tag(scope)
        }
      }
      .pickerStyle(.inline)
      Picker("Expires", selection: $model.newExpiry) {
        ForEach(TokenExpiry.allCases) { Text($0.label).tag($0) }
      }
      PrimaryButton("Create token", work: .working(when: model.isCreating)) {
        Task { await model.create() }
      }
      .disabled(!model.canSubmit)
    } header: {
      Text("Create an agent token").accessibilityFocused(focus, equals: .createHeading)
    } footer: {
      if let problem = model.nameProblem ?? model.createError {
        Text(problem).foregroundStyle(Color.palette.danger)
      } else {
        Text(AgentsModel.createNote)
      }
    }
  }
}

/// A value with a copy button (the web's CopyField). Secrets are selectable, never logged. "Copy"
/// reads "Copied" for two seconds after a copy, then reads "Copy" again, and VoiceOver hears the
/// state too (UX audit, 9 Dec 2026: it stayed "Copied" for good).
struct CopyRow: View {
  let label: String
  let value: String
  let copyLabel: String
  var secret = false
  /// Runs after each copy (Agents: the new token was copied, so hiding it no longer asks).
  var copied: (() -> Void)?
  @State private var copies = 0
  @State private var showsCopied = false

  /// How long "Copied" shows after a copy.
  static let copiedFor = Duration.seconds(2)

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(label).font(.subheadline.weight(.medium))
      Text(value)
        .font(secret ? .body.monospaced() : .callout.monospaced())
        .foregroundStyle(Color.palette.textPrimary)
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
      Button {
        copy()
        copies += 1
        showsCopied = true
        copied?()
      } label: {
        Label(showsCopied ? "Copied" : "Copy", systemImage: showsCopied ? "checkmark" : "doc.on.doc")
      }
      .buttonStyle(.nettSecondary)
      .accessibilityLabel(copyLabel)
      .accessibilityValue(showsCopied ? "Copied" : "")
    }
    .padding(.vertical, 4)
    .sensoryFeedback(.success, trigger: copies)
    .task(id: copies) {
      // A new copy cancels the wait and starts its own.
      guard showsCopied else { return }
      try? await Task.sleep(for: Self.copiedFor)
      if !Task.isCancelled { showsCopied = false }
    }
  }

  /// A secret leaves the clipboard after two minutes (Universal Clipboard stays: pasting into a
  /// Mac is the point).
  private func copy() {
    if secret {
      UIPasteboard.general.setItems(
        [[UTType.utf8PlainText.identifier: value]],
        options: [.expirationDate: Date.now.addingTimeInterval(AgentsModel.secretClipboardSeconds)])
    } else {
      UIPasteboard.general.string = value
    }
  }
}

#Preview("Agents") {
  NavigationStack { AgentsScreen() }.shellEnvironment(.preview())
}
#Preview("Agents, dark") {
  NavigationStack { AgentsScreen() }.shellEnvironment(.preview()).preferredColorScheme(.dark)
}
#Preview("Agents, large text") {
  NavigationStack { AgentsScreen() }.shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
