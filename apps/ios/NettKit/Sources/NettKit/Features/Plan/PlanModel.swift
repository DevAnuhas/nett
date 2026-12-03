import Foundation
import Observation

/// The Plan screen (web `/plan`): payday and savings, reserved, income, caps, goals, holdings,
/// projects and shared bills, each saved one section at a time with `setPlan`, plus the payday
/// savings decision when the cycle proposes one.
@Observable
@MainActor
public final class PlanModel {
  private let api: any NettAPI
  public let today: LocalDate
  public private(set) var screen: PlanScreen?
  /// Places, categories and people for the pickers; empty lists when they could not be read.
  public private(set) var lists = AccountsView(accounts: [], categories: [], incomeSources: [], people: [])
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?
  public private(set) var isSaving = false

  public init(api: any NettAPI, today: LocalDate = PlacesFormat.today()) {
    self.api = api
    self.today = today
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    async let listsCall = api.accounts()
    do {
      screen = try await api.plan()
      if let loaded = try? await listsCall { lists = loaded }
      loadError = nil
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// The plan's currency (its reserved amount's), for new amounts.
  public var currency: String { screen?.plan.reserved.currency ?? "LKR" }

  /// Own money places for "Move from / to", by name.
  public var moneyPlaces: [AccountSummary] { PersonModel.settlePlaces(lists.accounts) }

  /// Categories a cap or a shared bill can use, by name. (`AccountsView.categories` carries no
  /// system role, so the web's "not an answer" filter can't be applied here.)
  public var categories: [NamedRef] {
    lists.categories.map(\.ref).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
  }

  /// Categories without a cap yet, for "Add cap".
  public var uncappedCategories: [NamedRef] {
    let capped = Set(screen?.plan.caps.map(\.categoryId) ?? [])
    return categories.filter { !capped.contains($0.id) }
  }

  public var people: [NamedRef] {
    lists.people.map(\.ref).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
  }

  /// Every id → name the plan's sentences need (places and people).
  public var names: [String: String] {
    var names: [String: String] = [:]
    for account in lists.accounts { names[account.id] = account.name }
    for person in lists.people { names[person.id] = person.name }
    for category in lists.categories { names[category.id] = category.name }
    return names
  }

  public var savingsSentence: String? {
    screen.map { PlanWording.savingsSentence($0.plan.savings, names: names, currency: currency) }
  }

  public var savingsProposal: PlanWording.SavingsProposal? {
    screen.flatMap { PlanWording.savingsProposal($0, names: names) }
  }

  /// Saves one section, then reads the whole plan again (goals, holdings and Safe to spend move
  /// with it).
  public func save(_ input: SetPlanInput) async throws(APIError) {
    guard !isSaving else { throw .conflict("Already saving.") }
    isSaving = true
    defer { isSaving = false }
    let api = self.api
    _ = try await placesCall { try await api.setPlan(input) }
    await load()
  }

  /// Confirms or skips this payday's proposed savings transfer.
  public func decide(_ decision: SavingsDecision) async throws(APIError) {
    guard let proposal = savingsProposal else { return }
    try await save(.savingsDecision(.init(cycleId: proposal.cycleId, decision: decision)))
  }
}
