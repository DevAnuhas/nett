/// Owner-scoped suggestions and previous confirmations from `GET /v1/recurring`.
public struct RecurringCharges: Codable, Hashable, Sendable {
  public let suggestions: [RecurringCharge]
  public let confirmed: [RecurringCharge]

  public init(suggestions: [RecurringCharge], confirmed: [RecurringCharge]) {
    self.suggestions = suggestions
    self.confirmed = confirmed
  }
}

public struct RecurringCharge: Codable, Hashable, Sendable, Identifiable {
  public struct Evidence: Codable, Hashable, Sendable {
    public let id: String
    /// Local ledger date (YYYY-MM-DD).
    public let date: String
  }

  public let seriesId: String
  public let evidenceVersion: String
  public let merchant: String
  public let amount: Money
  public let cadence: RecurringCadence
  public let evidence: [Evidence]
  /// Local ledger date. A confirmation whose pattern is no longer current has no next date.
  public let nextExpected: String?

  public var id: String { seriesId }
}

public enum RecurringCadence: OpenStringEnum {
  case weekly, monthly, quarterly, yearly
  case unknown(String)

  public static let known: [Self] = [.weekly, .monthly, .quarterly, .yearly]

  public var rawValue: String {
    switch self {
    case .weekly: "weekly"
    case .monthly: "monthly"
    case .quarterly: "quarterly"
    case .yearly: "yearly"
    case .unknown(let raw): raw
    }
  }
}

/// `POST /v1/recurring/decision` checks the evidence version the person reviewed.
public struct RecurringDecisionInput: Codable, Hashable, Sendable {
  public enum Decision: String, Codable, Hashable, Sendable {
    case confirmed, dismissed
  }

  public let seriesId: String
  public let evidenceVersion: String
  public let decision: Decision

  public init(seriesId: String, evidenceVersion: String, decision: Decision) {
    self.seriesId = seriesId
    self.evidenceVersion = evidenceVersion
    self.decision = decision
  }
}
