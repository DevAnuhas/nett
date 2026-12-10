import Observation

/// One owner’s recurring suggestions and confirmations, shared by Questions and Plan.
@MainActor
@Observable
public final class RecurringChargesModel {
  private let api: any NettAPI
  private let sessions: SessionManager
  private let userId: String
  private var owner: SessionIdentity?
  private var newestRead = 0
  private var charges = RecurringCharges(suggestions: [], confirmed: [])
  private var pending: [String: RecurringDecisionInput.Decision] = [:]

  public init(api: any NettAPI, sessions: SessionManager, userId: String) {
    self.api = api
    self.sessions = sessions
    self.userId = userId
  }

  public var suggestions: [RecurringCharge] {
    charges.suggestions.filter { charge in
      charge.nextExpected.flatMap { LocalDate($0) } != nil && RecurringCadence.known.contains(charge.cadence)
    }
  }

  public var confirmed: [RecurringCharge] { charges.confirmed }

  public func pendingDecision(for seriesId: String) -> RecurringDecisionInput.Decision? { pending[seriesId] }

  /// A suggestion's two buttons, each naming what it records (trust rule 1): "Confirm recurring",
  /// and "Not recurring" (proposed; it read "Dismiss", which didn't say what happens).
  public static func label(_ decision: RecurringDecisionInput.Decision) -> String {
    switch decision {
    case .confirmed: "Confirm recurring"
    case .dismissed: "Not recurring"
    }
  }

  public func load() async {
    newestRead += 1
    let read = newestRead
    guard let active = await sessions.activeLocalSession(userId: userId), owner == nil || owner == active else { return }
    owner = active
    guard let result = try? await SessionIdentity.$required.withValue(active, operation: { try await api.recurringCharges() }),
      await sessions.activeLocalSession(userId: userId) == active,
      newestRead == read, !Task.isCancelled
    else { return }
    charges = result
  }

  /// The tap sends exactly the displayed series/version. Server state decides the outcome.
  public func decide(_ suggestion: RecurringCharge, as decision: RecurringDecisionInput.Decision) async -> String? {
    let id = suggestion.seriesId
    guard let owner, pending[id] == nil,
      suggestions.contains(where: { $0.seriesId == id && $0.evidenceVersion == suggestion.evidenceVersion })
    else { return nil }
    pending[id] = decision
    defer { pending[id] = nil }
    guard await sessions.activeLocalSession(userId: userId) == owner, !Task.isCancelled else { return nil }

    let input = RecurringDecisionInput(seriesId: id, evidenceVersion: suggestion.evidenceVersion, decision: decision)
    let message: String
    do {
      try await SessionIdentity.$required.withValue(owner) { try await api.decideRecurringCharge(input) }
      message = decision == .confirmed ? "Recurring charge confirmed" : "Suggestion dismissed"
    } catch APIError.conflict(let reason) {
      message = reason
    } catch {
      guard await sessions.activeLocalSession(userId: userId) == owner else { return nil }
      return APIError.userMessage(for: error)
    }

    guard await sessions.activeLocalSession(userId: userId) == owner else { return nil }
    // Keep a stale read from bringing the reviewed version back during reconciliation.
    newestRead += 1
    charges = RecurringCharges(
      suggestions: charges.suggestions.filter { $0.seriesId != id || $0.evidenceVersion != suggestion.evidenceVersion },
      confirmed: charges.confirmed)
    await load()
    guard await sessions.activeLocalSession(userId: userId) == owner else { return nil }
    return message
  }
}
