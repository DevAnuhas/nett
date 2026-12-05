import Foundation

// Profile, Home, devices, agent tokens, OAuth grants, audit and push:
// packages/server/src/contracts.ts and the app-only shapes of docs/ios/ARCHITECTURE.md §4.3.

/// The four onboarding steps, one flag each (`SetupSteps`).
public struct SetupSteps: Codable, Hashable, Sendable {
  public var accountsDone: Bool
  public var shortcutDone: Bool
  public var firstImportDone: Bool
  public var agentDone: Bool

  public init(accountsDone: Bool, shortcutDone: Bool, firstImportDone: Bool, agentDone: Bool) {
    self.accountsDone = accountsDone
    self.shortcutDone = shortcutDone
    self.firstImportDone = firstImportDone
    self.agentDone = agentDone
  }
}

/// `ProfileView.onboarding`: `SetupSteps & { dismissed, continued: SetupSteps }`, flattened.
public struct OnboardingState: Codable, Hashable, Sendable {
  /// Step done: the owner continued past it or its thing exists (D-034).
  public var accountsDone: Bool
  public var shortcutDone: Bool
  public var firstImportDone: Bool
  public var agentDone: Bool
  public var dismissed: Bool
  /// Only the steps left with Continue: where onboarding resumes.
  public var continued: SetupSteps

  public init(
    accountsDone: Bool, shortcutDone: Bool, firstImportDone: Bool, agentDone: Bool, dismissed: Bool,
    continued: SetupSteps
  ) {
    self.accountsDone = accountsDone
    self.shortcutDone = shortcutDone
    self.firstImportDone = firstImportDone
    self.agentDone = agentDone
    self.dismissed = dismissed
    self.continued = continued
  }

  /// The four done flags.
  public var steps: SetupSteps {
    SetupSteps(
      accountsDone: accountsDone, shortcutDone: shortcutDone, firstImportDone: firstImportDone, agentDone: agentDone)
  }
}

/// `GET /v1/me` (`ProfileView`, plus the app-only `trackFrom`).
public struct ProfileView: Codable, Hashable, Sendable {
  public var userId: String
  public var email: String?
  public var displayName: String?
  public var baseCurrency: String
  /// IANA time zone, e.g. 'Asia/Colombo'.
  public var timeZone: String
  public var pushThresholdMajor: Int
  /// 0...23.
  public var digestHour: Int
  /// 0 (Sunday) ... 6.
  public var cashCheckWeekday: Int
  public var onboarding: OnboardingState
  public var isDemo: Bool
  /// The first day Nett counts (YYYY-MM-DD): statement rows and SMS before it are left out. Nil:
  /// everything counts. Set with `ProfilePatch.trackFrom`.
  public var trackFrom: String?
  /// The person's AI switch (docs/ai.md §8). Nil until the app API sends it.
  public var aiEnabled: Bool?
  /// The disclosure version the person agreed to, and when. Nil until they have seen one (or until the
  /// app API sends it).
  public var aiConsent: AIConsent?
  /// Whether the consent counts, by the server's rule (`AIProfileFields.aiConsented`).
  public var aiConsented: Bool?
  /// The disclosure version the server holds as current.
  public var aiDisclosureVersion: String?

  public init(
    userId: String, email: String?, displayName: String?, baseCurrency: String, timeZone: String,
    pushThresholdMajor: Int, digestHour: Int, cashCheckWeekday: Int, onboarding: OnboardingState, isDemo: Bool,
    trackFrom: String? = nil, aiEnabled: Bool? = nil, aiConsent: AIConsent? = nil, aiConsented: Bool? = nil,
    aiDisclosureVersion: String? = nil
  ) {
    self.userId = userId
    self.email = email
    self.displayName = displayName
    self.baseCurrency = baseCurrency
    self.timeZone = timeZone
    self.pushThresholdMajor = pushThresholdMajor
    self.digestHour = digestHour
    self.cashCheckWeekday = cashCheckWeekday
    self.onboarding = onboarding
    self.isDemo = isDemo
    self.trackFrom = trackFrom
    self.aiEnabled = aiEnabled
    self.aiConsent = aiConsent
    self.aiConsented = aiConsented
    self.aiDisclosureVersion = aiDisclosureVersion
  }

  /// The AI fields as one value, once the app API sends them (all together, or none).
  public var aiFields: AIProfileFields? {
    guard let aiEnabled, let aiConsented, let aiDisclosureVersion else { return nil }
    return AIProfileFields(
      aiEnabled: aiEnabled, aiConsent: aiConsent, aiConsented: aiConsented, aiDisclosureVersion: aiDisclosureVersion)
  }
}

/// `PATCH /v1/me` `onboarding`: the setup flags the web's onboarding writes (docs/ios/API.md). A nil
/// flag is left as it is; the ones sent merge into the stored flags, so a step finished on the
/// phone is finished on the web. `continued` is derived by the server and never sent.
public struct OnboardingPatch: Codable, Hashable, Sendable {
  public var accountsDone: Bool?
  public var shortcutDone: Bool?
  public var firstImportDone: Bool?
  public var agentDone: Bool?
  public var dismissed: Bool?

  public init(
    accountsDone: Bool? = nil, shortcutDone: Bool? = nil, firstImportDone: Bool? = nil, agentDone: Bool? = nil,
    dismissed: Bool? = nil
  ) {
    self.accountsDone = accountsDone
    self.shortcutDone = shortcutDone
    self.firstImportDone = firstImportDone
    self.agentDone = agentDone
    self.dismissed = dismissed
  }

  /// True when no flag is set: the server refuses such a patch (400), so it is never sent.
  public var isEmpty: Bool {
    accountsDone == nil && shortcutDone == nil && firstImportDone == nil && agentDone == nil && dismissed == nil
  }
}

/// `PATCH /v1/me` (§4.2). A nil field is left as it is.
public struct ProfilePatch: Codable, Hashable, Sendable {
  /// `.null` (or blank) clears the name.
  public var displayName: Nullable<String>?
  public var pushThresholdMajor: Int?
  public var digestHour: Int?
  public var cashCheckWeekday: Int?
  /// The first day Nett counts (YYYY-MM-DD, today or earlier in the owner's zone). It cannot be
  /// cleared, as on the web; a new day applies to what arrives from then on.
  public var trackFrom: String?
  public var onboarding: OnboardingPatch?
  /// The AI switch (docs/ai.md §8).
  public var aiEnabled: Bool?
  /// The disclosure version the person was shown; the server refuses any but the current one and
  /// stamps the time.
  public var aiConsent: AISettingsPatch.Consent?

  public init(
    displayName: Nullable<String>? = nil, pushThresholdMajor: Int? = nil, digestHour: Int? = nil,
    cashCheckWeekday: Int? = nil, trackFrom: String? = nil, onboarding: OnboardingPatch? = nil,
    aiEnabled: Bool? = nil, aiConsent: AISettingsPatch.Consent? = nil
  ) {
    self.displayName = displayName
    self.pushThresholdMajor = pushThresholdMajor
    self.digestHour = digestHour
    self.cashCheckWeekday = cashCheckWeekday
    self.trackFrom = trackFrom
    self.onboarding = onboarding
    self.aiEnabled = aiEnabled
    self.aiConsent = aiConsent
  }
}

/// `GET /v1/home` (§4.3).
public struct HomeView: Codable, Hashable, Sendable {
  public struct Profile: Codable, Hashable, Sendable {
    public var displayName: String?
    public var baseCurrency: String
    public var timeZone: String
    public var isDemo: Bool

    public init(displayName: String?, baseCurrency: String, timeZone: String, isDemo: Bool) {
      self.displayName = displayName
      self.baseCurrency = baseCurrency
      self.timeZone = timeZone
      self.isDemo = isDemo
    }
  }

  public var safeToSpend: SafeToSpend
  /// The app splits them into Everyday and Savings & investments.
  public var accounts: [AccountSummary]
  /// `goals.getHoldings`, the same as `PlanScreen.holdings`: an investment place is shown at its
  /// value, not its cost (D-038).
  public var holdings: [HoldingView]
  public var queue: ReviewQueue
  /// Spending by category for the current cycle.
  public var cycleSpending: SpendingReport?
  public var profile: Profile

  public init(
    safeToSpend: SafeToSpend, accounts: [AccountSummary], holdings: [HoldingView], queue: ReviewQueue,
    cycleSpending: SpendingReport?, profile: Profile
  ) {
    self.safeToSpend = safeToSpend
    self.accounts = accounts
    self.holdings = holdings
    self.queue = queue
    self.cycleSpending = cycleSpending
    self.profile = profile
  }
}

/// A phone that sends bank texts (`DeviceView`).
public struct DeviceView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var tokenPrefix: String
  public var createdAt: Date
  public var lastUsedAt: Date?
  public var revokedAt: Date?
  public var smsCount: Int

  public init(
    id: String, name: String, tokenPrefix: String, createdAt: Date, lastUsedAt: Date? = nil, revokedAt: Date? = nil,
    smsCount: Int
  ) {
    self.id = id
    self.name = name
    self.tokenPrefix = tokenPrefix
    self.createdAt = createdAt
    self.lastUsedAt = lastUsedAt
    self.revokedAt = revokedAt
    self.smsCount = smsCount
  }
}

/// Something with a secret shown once (`CreatedSecret<T>`). The token is never stored in plain text
/// on the server; the app keeps a device token in the Keychain.
public struct CreatedSecret<Item: Codable & Hashable & Sendable>: Codable, Hashable, Sendable {
  public var item: Item
  public var token: String

  public init(item: Item, token: String) {
    self.item = item
    self.token = token
  }
}

/// `POST /v1/devices` (§4.3: `{ item: DeviceView, token }`).
public typealias CreatedDevice = CreatedSecret<DeviceView>

/// A token an AI agent uses (`AgentTokenView`).
public struct AgentTokenView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var scope: TokenScope
  public var tokenPrefix: String
  public var createdAt: Date
  public var lastUsedAt: Date?
  public var expiresAt: Date?
  public var revokedAt: Date?

  public init(
    id: String, name: String, scope: TokenScope, tokenPrefix: String, createdAt: Date, lastUsedAt: Date? = nil,
    expiresAt: Date? = nil, revokedAt: Date? = nil
  ) {
    self.id = id
    self.name = name
    self.scope = scope
    self.tokenPrefix = tokenPrefix
    self.createdAt = createdAt
    self.lastUsedAt = lastUsedAt
    self.expiresAt = expiresAt
    self.revokedAt = revokedAt
  }
}

/// An OAuth client (an AI app) the owner connected (`OAuthGrantView`).
public struct OAuthGrantView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var clientId: String
  public var clientName: String?
  public var scope: TokenScope
  public var createdAt: Date
  public var lastUsedAt: Date?
  public var revokedAt: Date?

  public init(
    id: String, clientId: String, clientName: String?, scope: TokenScope, createdAt: Date, lastUsedAt: Date? = nil,
    revokedAt: Date? = nil
  ) {
    self.id = id
    self.clientId = clientId
    self.clientName = clientName
    self.scope = scope
    self.createdAt = createdAt
    self.lastUsedAt = lastUsedAt
    self.revokedAt = revokedAt
  }
}

/// `GET /v1/agents`: `{ tokens, grants }`.
public struct AgentsView: Codable, Hashable, Sendable {
  public var tokens: [AgentTokenView]
  public var grants: [OAuthGrantView]

  public init(tokens: [AgentTokenView], grants: [OAuthGrantView]) {
    self.tokens = tokens
    self.grants = grants
  }
}

/// `POST /v1/agent-tokens`: `{ name, scope, expiresInDays? }`.
public struct CreateAgentTokenInput: Codable, Hashable, Sendable {
  public var name: String
  public var scope: TokenScope
  /// nil = never expires.
  public var expiresInDays: Int?

  public init(name: String, scope: TokenScope, expiresInDays: Int? = nil) {
    self.name = name
    self.scope = scope
    self.expiresInDays = expiresInDays
  }
}

/// One audit log entry (`AuditEntryView`).
public struct AuditEntryView: Codable, Hashable, Sendable, Identifiable {
  /// Increasing; pass as `before` to page back.
  public var id: Int64
  public var at: Date
  public var actorType: ActorType
  public var actorLabel: String?
  /// e.g. 'app.resolve_question'.
  public var action: String
  public var targetType: String?
  public var targetId: String?
  public var outcome: AuditOutcome

  public init(
    id: Int64, at: Date, actorType: ActorType, actorLabel: String?, action: String, targetType: String?,
    targetId: String?, outcome: AuditOutcome
  ) {
    self.id = id
    self.at = at
    self.actorType = actorType
    self.actorLabel = actorLabel
    self.action = action
    self.targetType = targetType
    self.targetId = targetId
    self.outcome = outcome
  }
}

/// `POST /v1/push-tokens` (§4.3).
public struct PushTokenInput: Codable, Hashable, Sendable {
  /// APNs device token, hex, 64-200 characters.
  public var token: String
  public var environment: PushEnvironment
  /// This phone's ingest device, for the Settings row.
  public var deviceId: String?

  public init(token: String, environment: PushEnvironment, deviceId: String? = nil) {
    self.token = token
    self.environment = environment
    self.deviceId = deviceId
  }
}

extension HomeView {
  /// `holdings` arrived with the server follow-up (app-api `f469569`); a function deployed before
  /// it omits the key, and Home must still decode: an additive server change never breaks the app.
  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.init(
      safeToSpend: try container.decode(SafeToSpend.self, forKey: .safeToSpend),
      accounts: try container.decode([AccountSummary].self, forKey: .accounts),
      holdings: try container.decodeIfPresent([HoldingView].self, forKey: .holdings) ?? [],
      queue: try container.decode(ReviewQueue.self, forKey: .queue),
      cycleSpending: try container.decodeIfPresent(SpendingReport.self, forKey: .cycleSpending),
      profile: try container.decode(Profile.self, forKey: .profile)
    )
  }
}
