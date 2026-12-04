import NettKit
import SwiftUI
import UniformTypeIdentifiers
import UIKit

/// Settings → Agents and tokens (the web's AgentsSection): the MCP URL, agent tokens (create with
/// name, scope and expiry; the token shown once; revoke confirmed) and connected apps (disconnect
/// confirmed).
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
    return List {
      Section {
        CopyRow(label: "MCP server URL", value: model.mcpURL.absoluteString, copyLabel: "Copy URL")
      } footer: {
        Text(AgentsModel.intro)
      }

      if let created = model.created {
        CreatedTokenSection(model: model, created: created)
      }

      Section {
        if !model.hasLoaded, model.isLoading {
          ProgressView().frame(maxWidth: .infinity)
        }
        ForEach(model.tokens) { token in
          AccessRow(
            name: token.name, scope: token.scope, line: AgentsModel.tokenLine(token, dates: dates),
            busy: model.revoking.contains(token.id), actionLabel: "Revoke"
          ) { revokingToken = token }
          .accessibilityFocused($focus, equals: .token(token.id))
        }
      } header: {
        Text("Agent tokens").accessibilityFocused($focus, equals: .tokensHeading)
      } footer: {
        if let error = model.loadError ?? model.actionError {
          Text(error).foregroundStyle(Color.palette.danger)
        } else if let note = model.demoNote {
          Text(note)
        }
      }

      if model.canCreate, model.created == nil {
        CreateTokenSection(model: model)
      }

      if !model.grants.isEmpty {
        Section {
          ForEach(model.grants) { grant in
            AccessRow(
              name: AgentsModel.grantName(grant), scope: grant.scope,
              line: AgentsModel.usedLine(grant.lastUsedAt, dates: dates), busy: model.revoking.contains(grant.id),
              actionLabel: "Disconnect"
            ) { revokingGrant = grant }
            .accessibilityFocused($focus, equals: .grant(grant.id))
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

/// A token or a connected app: name, scope, when it was used; swipe, menu or VoiceOver to revoke.
private struct AccessRow: View {
  let name: String
  let scope: TokenScope
  let line: String
  let busy: Bool
  let actionLabel: String
  let action: () -> Void

  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          Text(name).foregroundStyle(Color.palette.textPrimary)
          Text(scope.label)
            .font(.caption.weight(.medium))
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Color.palette.raised, in: .capsule)
            .foregroundStyle(Color.palette.textMuted)
        }
        Text(line).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      Spacer()
      if busy { ProgressView() }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(name), \(scope.label)")
    .accessibilityValue(line)
    .swipeActions { Button(actionLabel, role: .destructive, action: action) }
    .contextMenu { Button(actionLabel, systemImage: "xmark.circle", role: .destructive, action: action) }
    .accessibilityAction(named: Text(actionLabel), action)
  }
}

/// The new token, once: copy it now.
private struct CreatedTokenSection: View {
  let model: AgentsModel
  let created: CreatedSecret<AgentTokenView>

  var body: some View {
    Section {
      CopyRow(label: "Agent token", value: created.token, copyLabel: "Copy token", secret: true)
      if let command = model.claudeCommand {
        CopyRow(label: "Add it to Claude Code", value: command, copyLabel: "Copy command")
      }
      Button("Done") { model.dismissCreated() }
        .frame(maxWidth: .infinity)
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

/// Name, what it can do, when it stops; "Create token".
private struct CreateTokenSection: View {
  @Bindable var model: AgentsModel

  var body: some View {
    Section {
      TextField("Token name, like Claude Code", text: $model.newName)
        .textInputAutocapitalization(.words)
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
      Text("Create an agent token")
    } footer: {
      if let problem = model.nameProblem ?? model.createError {
        Text(problem).foregroundStyle(Color.palette.danger)
      } else {
        Text("A token lets your own AI agent use Nett as you. Read-only access runs in a read-only database transaction.")
      }
    }
  }
}

/// A value with a copy button (the web's CopyField). Secrets are selectable, never logged.
struct CopyRow: View {
  let label: String
  let value: String
  let copyLabel: String
  var secret = false
  @State private var copied = 0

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
        copied += 1
      } label: {
        Label(copied > 0 ? "Copied" : "Copy", systemImage: copied > 0 ? "checkmark" : "doc.on.doc")
      }
      .buttonStyle(.bordered)
      .accessibilityLabel(copyLabel)
    }
    .padding(.vertical, 4)
    .sensoryFeedback(.success, trigger: copied)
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
