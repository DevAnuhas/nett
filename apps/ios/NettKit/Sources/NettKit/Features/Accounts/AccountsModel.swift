import Foundation
import Observation

/// The Accounts screen: money places in the web's two groups, Everyday and Savings & investments,
/// built exactly as Home builds them (`HomeAccounts.groups`: same rows, figures, totals and D-040
/// freshness chips), so Home and Accounts never disagree. Investment places show their holdings'
/// value, not their cost (D-038).
@Observable
@MainActor
public final class AccountsModel {
  private let api: any NettAPI
  public let today: LocalDate
  public private(set) var groups: [HomeAccountGroup] = []
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(api: any NettAPI, today: LocalDate = PlacesFormat.today()) {
    self.api = api
    self.today = today
  }

  /// Reads the places and, when there is an investment place, the holdings (without them,
  /// investments show their ledger figure, as the web falls back). A cancelled read shows nothing.
  public func load() async {
    isLoading = true
    defer { isLoading = false }
    do {
      let accounts = try await api.accounts().accounts
      var holdings: [HoldingView] = []
      if accounts.contains(where: { $0.kind == .investment && !$0.archived }) {
        holdings = (try? await api.plan().holdings) ?? []
      }
      groups = HomeAccounts.groups(accounts, investments: InvestmentSummary.byPlace(holdings), today: today)
      loadError = nil
      hasLoaded = true
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }
}

/// One place: its figure and how far it is verified, freshness, how texts and statements find it,
/// recent transactions, and editing, adding aliases and archiving.
@Observable
@MainActor
public final class AccountDetailModel {
  public let accountId: String
  private let api: any NettAPI
  public let today: LocalDate
  public private(set) var account: AccountSummary?
  public private(set) var recent: [TransactionListItem] = []
  private var nextCursor: String?
  public private(set) var isLoadingMore = false
  /// Banks and wallets, for the place's bank name and the edit picker; empty when unreadable.
  public private(set) var institutions: [InstitutionView] = []
  public private(set) var investment: InvestmentSummary?
  /// Aliases added on this screen. The API does not list a place's aliases yet.
  public private(set) var addedAliases: [AccountAliasInput] = []
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?

  public init(accountId: String, api: any NettAPI, today: LocalDate = PlacesFormat.today()) {
    self.accountId = accountId
    self.api = api
    self.today = today
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    async let institutionsCall = api.institutions()
    do {
      let detail = try await api.account(id: accountId)
      account = detail.account
      recent = detail.recent.items
      nextCursor = detail.recent.nextCursor
      institutions = (try? await institutionsCall) ?? institutions
      if detail.account.kind == .investment {
        let holdings = (try? await api.plan().holdings) ?? []
        investment = InvestmentSummary.byPlace(holdings)[accountId]
      }
      loadError = nil
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// Whether older transactions exist beyond those shown.
  public var hasMoreRecent: Bool { nextCursor != nil }

  /// Appends the next page of this place's transactions.
  public func loadMoreRecent() async throws(APIError) {
    guard let cursor = nextCursor, !isLoadingMore else { return }
    isLoadingMore = true
    defer { isLoadingMore = false }
    let api = self.api
    let accountId = self.accountId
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

  /// The header's figure, as Home's row shows it: a balance (an investment's holdings value,
  /// D-038), or the SMS movement for a place no statement anchors.
  public var figure: PlaceFigure? {
    account.map { HomeAccounts.figure($0, shown: investment?.value ?? $0.balances, today: today) }
  }

  /// The D-040 chips, exactly as Home shows them.
  public var chips: [FreshnessChip] {
    account.map { HomeAccounts.chips($0, investment: investment, today: today) } ?? []
  }

  /// `Commercial Bank of Ceylon, Bank account ••0001`, `Money market fund`, `Cash`.
  public var detailLine: String {
    guard let account else { return "" }
    let kind = investment?.label ?? HomeAccounts.kindDetail(account)
    return [institution?.name, kind.isEmpty ? nil : kind].compactMap(\.self).joined(separator: ", ")
  }

  /// The verification lines under the figure (statement places only).
  public var verificationLines: [String] {
    account?.verification.map { AccountWording.verificationLines($0, today: today) } ?? []
  }

  /// A place known only from SMS offers "Import a statement to see the balance".
  public var offersImport: Bool { account.map { !HomeAccounts.isBalanceKnown($0) } ?? false }

  /// Bank accounts and cards get their real balance from a statement.
  public var canImportStatement: Bool { account.map { [.bank, .creditCard].contains($0.kind) } ?? false }

  /// The header's own "Import a statement to see the balance" link: only where the screen's primary
  /// button isn't already "Import statement", so the screen never offers the import twice (UX audit,
  /// 9 Dec 2026).
  public var offersHeaderImport: Bool { offersImport && !canImportStatement }

  public var isCashPlace: Bool { account?.kind == .cash }

  /// Money places can be renamed and re-pointed.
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
      + "Timeline. You can't bring it back from the app. Nett only archives an account with nothing left in it."
  }

  public var archiveButton: String { "Archive \(account?.name ?? "account")" }

  /// Saves an edit. Returns the updated place.
  @discardableResult
  public func save(_ patch: UpdateAccountInput) async throws(APIError) -> AccountSummary {
    let api = self.api
    let accountId = self.accountId
    let updated = try await placesCall { try await api.updateAccount(id: accountId, patch) }
    account = updated
    return updated
  }

  /// Adds a routing alias; returns what was added, in words: `Added card ending 1234`.
  public func addAlias(_ alias: AccountAliasInput) async throws(APIError) -> String {
    let api = self.api
    let accountId = self.accountId
    try await placesCall { try await api.addAlias(accountId: accountId, alias) }
    addedAliases.append(alias)
    return "Added \(AliasForm.describe(alias))"
  }

  /// Archives the place. The server refuses a place that still holds money (its message says what
  /// to do) and built-in places.
  public func archive() async throws(APIError) {
    let api = self.api
    let accountId = self.accountId
    try await placesCall { try await api.archiveAccount(id: accountId) }
    account?.archived = true
    account?.isSpendable = false
  }
}
