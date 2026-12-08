import Foundation
import Observation

/// When a new agent token stops working. The web offers no choice (never); the app offers these,
/// default never: PROPOSED.
public enum TokenExpiry: Int, CaseIterable, Sendable, Identifiable {
  case never = 0
  case days30 = 30
  case days90 = 90
  case days365 = 365

  public var id: Int { rawValue }
  public var expiresInDays: Int? { self == .never ? nil : rawValue }

  public var label: String {
    switch self {
    case .never: "Never"
    case .days30: "After 30 days"
    case .days90: "After 90 days"
    case .days365: "After a year"
    }
  }
}

extension TokenScope {
  /// The web's chip words.
  public var label: String {
    switch self {
    case .read: "Read only"
    case .readWrite: "Read and write"
    case .unknown: "Limited"
    }
  }

  /// The web's ScopeChoice descriptions.
  public var explanation: String {
    switch self {
    case .read: "See balances, transactions and questions. Change nothing."
    case .readWrite: "Also answer questions, add rules and transactions, import statements."
    case .unknown: "Access this version of the app does not know."
    }
  }
}

/// Settings → Agents & tokens (the web's AgentsSection, CreateAgentToken, RevokeButton).
@MainActor
@Observable
public final class AgentsModel {
  public private(set) var tokens: [AgentTokenView] = []
  public private(set) var grants: [OAuthGrantView] = []

  /// What VoiceOver focus can move to after a revoke or a disconnect.
  public enum Focus: Hashable, Sendable {
    case token(String)
    case grant(String)
    /// "Agent tokens".
    case tokensHeading
    /// "Connected apps".
    case appsHeading
  }

  /// Where focus goes after a revoke or disconnect: the next item in the same list, else its
  /// heading. When the last connected app goes, its section goes with it: then "Agent tokens".
  public private(set) var focusAfterRevoke: FocusRequest<Focus>?
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: String?

  public var newName = ""
  public var newScope: TokenScope = .read
  public var newExpiry: TokenExpiry = .never
  public private(set) var isCreating = false
  public private(set) var createError: String?
  /// The token just made: shown once, never again.
  public private(set) var created: CreatedSecret<AgentTokenView>?
  public private(set) var revoking: Set<String> = []
  public private(set) var actionError: String?
  /// Bumped after each successful write (the view's success haptic).
  public private(set) var writes = 0

  public let mcpURL: URL
  public let isDemo: Bool
  private let api: any NettAPI

  public init(api: any NettAPI, supabaseURL: URL, isDemo: Bool) {
    self.api = api
    self.isDemo = isDemo
    mcpURL = supabaseURL.appending(path: "functions/v1/mcp")
  }

  /// Draft for the owner (docs/ai.md §8: phase C replaces "no AI of its own"; the web uses the same
  /// words).
  public static let intro =
    "Your agent does its work through this MCP server, with the token you give it. Nett’s built-in AI is separate: it files payments it’s sure of and asks you about the rest."
  public static let maxName = 60
  public static let shownOnce = "Shown once: Nett keeps only a fingerprint of it."
  public static let copyWarning = "Copy it now. Anyone with this token can use your ledger as your agent."
  /// A copied token leaves the clipboard after this long (the security review: 2 minutes).
  public static let secretClipboardSeconds: TimeInterval = 120

  /// The demo refuses new tokens (the server's assertNotDemo), so it is not offered there.
  public var canCreate: Bool { !isDemo }
  public var demoNote: String? { isDemo && tokens.isEmpty ? "Not available in the demo." : nil }

  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    do {
      let view = try await api.agents()
      tokens = view.tokens.filter { $0.revokedAt == nil }
      grants = view.grants.filter { $0.revokedAt == nil }
      loadError = nil
      hasLoaded = true
    } catch {
      loadError = APIError.userMessage(for: error)
    }
  }

  private var trimmedName: String { newName.trimmingCharacters(in: .whitespacesAndNewlines) }

  public var nameProblem: String? {
    trimmedName.count > Self.maxName ? "Keep the name to \(Self.maxName) characters." : nil
  }

  public var canSubmit: Bool { !trimmedName.isEmpty && nameProblem == nil && !isCreating && canCreate }

  /// "Create token".
  public func create() async {
    guard canSubmit else { return }
    isCreating = true
    defer { isCreating = false }
    createError = nil
    do {
      let secret = try await api.createAgentToken(
        CreateAgentTokenInput(name: trimmedName, scope: newScope, expiresInDays: newExpiry.expiresInDays))
      created = secret
      tokens.insert(secret.item, at: 0)
      newName = ""
      newScope = .read
      newExpiry = .never
      writes += 1
    } catch {
      createError = APIError.userMessage(for: error)
    }
  }

  /// Hides the token for good ("Done").
  public func dismissCreated() {
    created = nil
  }

  /// The web's "Add it to Claude Code" line for the token just made.
  public var claudeCommand: String? {
    created.map {
      "claude mcp add --transport http nett \(mcpURL.absoluteString) --header \"Authorization: Bearer \($0.token)\""
    }
  }

  /// "Revoke" after the confirmation. True when it is gone.
  @discardableResult
  public func revoke(token: AgentTokenView) async -> Bool {
    await revoke(id: token.id) { try await self.api.revokeAgentToken(id: token.id) } done: {
      let next: Focus =
        switch RemovalFocus.after(removing: token.id, from: self.tokens.map(\.id)) {
        case .item(let id): .token(id)
        case .heading: .tokensHeading
        }
      self.focusAfterRevoke = FocusRequest(next, serial: self.writes + 1)
      self.tokens.removeAll { $0.id == token.id }
    }
  }

  /// "Disconnect" after the confirmation.
  @discardableResult
  public func revoke(grant: OAuthGrantView) async -> Bool {
    await revoke(id: grant.id) { try await self.api.revokeOAuthGrant(id: grant.id) } done: {
      let next: Focus =
        switch RemovalFocus.after(removing: grant.id, from: self.grants.map(\.id)) {
        case .item(let id): .grant(id)
        case .heading: self.grants.count > 1 ? .appsHeading : .tokensHeading
        }
      self.focusAfterRevoke = FocusRequest(next, serial: self.writes + 1)
      self.grants.removeAll { $0.id == grant.id }
    }
  }

  private func revoke(id: String, call: () async throws -> Void, done: () -> Void) async -> Bool {
    guard !revoking.contains(id) else { return false }
    revoking.insert(id)
    defer { revoking.remove(id) }
    actionError = nil
    do {
      try await call()
    } catch APIError.notFound {
      // Already revoked elsewhere: the outcome is the same.
    } catch {
      actionError = APIError.userMessage(for: error)
      return false
    }
    done()
    writes += 1
    return true
  }

  // MARK: Words

  public static func usedLine(_ lastUsedAt: Date?, dates: SettingsDates) -> String {
    lastUsedAt.map { "Last used \(dates.day($0))" } ?? "Not used yet"
  }

  public static func tokenLine(_ token: AgentTokenView, dates: SettingsDates) -> String {
    var parts = ["\(usedLine(token.lastUsedAt, dates: dates)).", "Token \(token.tokenPrefix)…"]
    if let expires = token.expiresAt {
      parts.append(expires <= dates.now ? "Expired." : "Expires \(dates.day(expires)).")
    }
    return parts.joined(separator: " ")
  }

  public static func grantName(_ grant: OAuthGrantView) -> String {
    let name = grant.clientName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return name.isEmpty ? "Unnamed app" : name
  }

  /// The confirmations (the web's RevokeButton copy).
  public enum Confirm {
    public static let tokenTitle = "Revoke this token?"
    public static let tokenMessage = "Any agent using it loses access at once. This cannot be undone."
    public static let grantTitle = "Disconnect this app?"
    public static let grantMessage = "It loses access to Nett at once. It can ask again, and you choose again."
  }
}
