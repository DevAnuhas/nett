import Foundation
import Observation

/// Runs an API call and reports any failure as an `APIError` (the protocol's calls throw untyped).
/// Anything that is not an `APIError` is a client bug, reported as `.server`. Runs on the caller's
/// actor, so view models can pass closures that read their state.
func placesCall<Value>(
  isolation: isolated (any Actor)? = #isolation, _ body: () async throws -> Value
) async throws(APIError) -> Value {
  do {
    return try await body()
  } catch let error as APIError {
    throw error
  } catch is CancellationError {
    throw .offline
  } catch {
    throw .server(String(describing: error))
  }
}

extension PlacesFormat {
  /// Today on this phone (its time zone stands in for the owner's, which only Home loads).
  public static func today(now: Date = Date(), timeZone: TimeZone = .current) -> LocalDate {
    LocalDate(containing: now, in: timeZone)
  }

  /// The sample data's today (3 Dec 2026 in Colombo), for previews and tests.
  public static var sampleToday: LocalDate {
    today(now: SampleData.now, timeZone: TimeZone(identifier: SampleData.timeZoneIdentifier) ?? .gmt)
  }
}

/// The Accounts screen: money places in the web's two groups, Everyday and Savings & investments,
/// each with a quiet total (web `lib/home/account-groups.ts`). Investment places show their
/// holdings' value, not their cost (D-038).
@Observable
@MainActor
public final class AccountsModel {
  public struct Group: Identifiable, Hashable, Sendable {
    public enum Key: String, Hashable, Sendable { case everyday, savings }

    public let key: Key
    public let title: String
    public let accounts: [AccountSummary]
    /// Per currency, over the places whose balance is known; cards count as what they owe.
    public let totals: [Money]
    /// Places left out of the total because their balance is not known (no statement yet).
    public let leftOut: Int

    public var id: Key { key }

    /// `1 account without a statement is not in this total.`
    public var leftOutNote: String? {
      switch leftOut {
      case 0: nil
      case 1: "1 account without a statement is not in this total."
      default: "\(leftOut) accounts without a statement are not in this total."
      }
    }
  }

  private let api: any NettAPI
  public private(set) var groups: [Group] = []
  /// Investment places' holdings by place id (D-038). Empty when the plan could not be read.
  public private(set) var investments: [String: PlaceInvestment] = [:]
  /// Banks and wallets by code, for names and logos. Empty when they could not be read.
  public private(set) var institutions: [String: InstitutionView] = [:]
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(api: any NettAPI) {
    self.api = api
  }

  /// Reads the places, the institutions and the holdings. Only the places are required: without
  /// institutions rows show monograms, without holdings investments show their ledger figure.
  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    // Optional reads run alongside the required one; async let drops typed throws, so they use try?.
    async let institutionsCall = placesCall { try await api.institutions() }
    async let planCall = placesCall { try await api.plan() }
    do throws(APIError) {
      let accounts = try await placesCall { try await api.accounts() }.accounts
      let holdings = (try? await planCall.holdings) ?? []
      let list = (try? await institutionsCall) ?? []
      investments = PlaceInvestment.byPlace(holdings)
      institutions = Dictionary(list.map { ($0.code, $0) }, uniquingKeysWith: { first, _ in first })
      groups = Self.group(accounts, investments: investments)
      loadError = nil
      hasLoaded = true
    } catch {
      loadError = error
    }
  }

  /// The figure a row shows: the holdings' value for an investment place when known, else the
  /// ledger balances.
  public func shownBalances(_ account: AccountSummary) -> [Money] {
    investments[account.id]?.value ?? account.balances
  }

  public func institution(for account: AccountSummary) -> InstitutionView? {
    account.bankCode.flatMap { institutions[$0] }
  }

  /// Everyday (bank, card, cash, wallet) and Savings & investments; archived places and empty
  /// groups are left out (web `groupAccounts`).
  public static func group(_ accounts: [AccountSummary], investments: [String: PlaceInvestment] = [:]) -> [Group] {
    let definitions: [(Group.Key, String, Set<AccountKind>)] = [
      (.everyday, "Everyday", [.bank, .creditCard, .cash, .wallet]),
      (.savings, "Savings & investments", [.investment]),
    ]
    return definitions.compactMap { key, title, kinds in
      let members = accounts.filter { kinds.contains($0.kind) && !$0.archived }
      guard !members.isEmpty else { return nil }
      let known = members.filter(AccountWording.balanceIsKnown)
      let shown = known.flatMap { investments[$0.id]?.value ?? $0.balances }
      return Group(
        key: key, title: title, accounts: members, totals: PlaceMoney.sum(shown), leftOut: members.count - known.count)
    }
  }
}

/// One place: its balance and how far it is verified, freshness, how texts and statements find
/// it, recent transactions, and editing, adding aliases and archiving.
@Observable
@MainActor
public final class AccountDetailModel {
  public let accountId: String
  private let api: any NettAPI
  public private(set) var account: AccountSummary?
  public private(set) var recent: [TransactionListItem] = []
  private var nextCursor: String?
  public private(set) var isLoadingMore = false
  /// Banks or wallets of this place's kind, for its name, logo and the edit picker.
  public private(set) var institutions: [InstitutionView] = []
  public private(set) var investment: PlaceInvestment?
  /// Aliases added on this screen. The API does not list a place's aliases yet.
  public private(set) var addedAliases: [AccountAliasInput] = []
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(accountId: String, api: any NettAPI) {
    self.accountId = accountId
    self.api = api
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    let accountId = self.accountId
    async let institutionsCall = placesCall { try await api.institutions() }
    do throws(APIError) {
      let detail = try await placesCall { try await api.account(id: accountId) }
      account = detail.account
      recent = detail.recent.items
      nextCursor = detail.recent.nextCursor
      institutions = (try? await institutionsCall) ?? []
      if detail.account.kind == .investment {
        let holdings = (try? await placesCall { try await api.plan() }.holdings) ?? []
        investment = PlaceInvestment.byPlace(holdings)[accountId]
      }
      loadError = nil
    } catch {
      loadError = error
    }
  }

  /// Whether older transactions exist beyond those shown.
  public var hasMoreRecent: Bool { nextCursor != nil }

  /// Appends the next page of this place's transactions.
  public func loadMoreRecent() async throws(APIError) {
    guard let cursor = nextCursor, !isLoadingMore else { return }
    isLoadingMore = true
    defer { isLoadingMore = false }
    let page = try await placesCall {
      try await api.transactions(TransactionFilter(accountId: accountId, limit: 20, cursor: cursor))
    }
    let known = Set(recent.map(\.id))
    recent += page.items.filter { !known.contains($0.id) }
    nextCursor = page.nextCursor
  }

  public var institution: InstitutionView? {
    account?.bankCode.flatMap { code in institutions.first { $0.code == code } }
  }

  /// The figure the header shows: the holdings' value for an investment place (D-038).
  public var shownBalances: [Money] { investment?.value ?? account?.balances ?? [] }

  /// Bank accounts and cards get their real balance from a statement.
  public var canImportStatement: Bool { account.map { [.bank, .creditCard].contains($0.kind) } ?? false }

  public var isCashPlace: Bool { account?.kind == .cash }

  /// Money places can be renamed and re-pointed; system places other than cash are not shown here.
  public var canEdit: Bool {
    guard let account, !account.archived else { return false }
    return [.bank, .creditCard, .cash, .wallet, .investment].contains(account.kind)
  }

  /// Built-in places (the cash wallet) can't be archived (server rule).
  public var canArchive: Bool { canEdit && account?.systemRole == nil }

  public var aliasKinds: [AliasKind] { account.map { AliasForm.kinds(for: $0.kind) } ?? [] }

  /// The archive confirmation states the consequence (trust rule 3).
  public var archiveTitle: String { "Archive \(account?.name ?? "this account")?" }

  public var archiveMessage: String {
    "It leaves Accounts and Home and stops counting toward Safe to spend. Its history stays in the "
      + "Timeline. You can't bring it back from the app. nett only archives an account with nothing left in it."
  }

  public var archiveButton: String { "Archive \(account?.name ?? "account")" }

  /// Saves an edit. Returns the updated place.
  @discardableResult
  public func save(_ patch: UpdateAccountInput) async throws(APIError) -> AccountSummary {
    let updated = try await placesCall { try await api.updateAccount(id: accountId, patch) }
    account = updated
    return updated
  }

  /// Adds a routing alias; returns what was added, in words: `Added card ending 1234`.
  public func addAlias(_ alias: AccountAliasInput) async throws(APIError) -> String {
    try await placesCall { try await api.addAlias(accountId: accountId, alias) }
    addedAliases.append(alias)
    return "Added \(AliasForm.describe(alias))"
  }

  /// Archives the place. The server refuses a place that still holds money (its message says what
  /// to do) and built-in places.
  public func archive() async throws(APIError) {
    try await placesCall { try await api.archiveAccount(id: accountId) }
    account?.archived = true
    account?.isSpendable = false
  }
}
