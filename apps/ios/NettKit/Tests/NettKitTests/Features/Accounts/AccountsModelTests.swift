import Foundation
import Testing
@testable import NettKit

@Suite("Accounts: view models over MockNettAPI")
@MainActor
struct AccountsModelTests {
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }
  private let today = PlacesFormat.sampleToday

  @Test("the list is Home's groups: Everyday and Savings & investments, without archived places")
  func groups() async throws {
    let api = MockNettAPI()
    let model = AccountsModel(api: api, today: today)
    await model.load()
    #expect(model.loadError == nil && model.hasLoaded)
    #expect(model.groups.map(\.title) == ["Everyday", "Savings & investments"])
    let everyday = try #require(model.groups.first)
    #expect(Set(everyday.rows.map(\.id)) == [
      SampleData.Ids.comBank, SampleData.Ids.sampath, SampleData.Ids.comBankCredit, SampleData.Ids.cash, SampleData.Ids.genie,
    ])
    #expect(!model.groups.flatMap(\.rows).contains { $0.id == SampleData.Ids.oldSavings })
    // Sampath is known only from SMS: left out of the total, with a note.
    #expect(everyday.leftOutNote == "1 account without a statement is not in this total.")
    #expect(everyday.totals == [lkr(14_250_050 - 4_567_800 + 450_000 + 125_000)])
    // Exactly what Home shows for the same data.
    let accounts = try await api.accounts().accounts
    let holdings = try await api.plan().holdings
    #expect(model.groups == HomeAccounts.groups(accounts, investments: InvestmentSummary.byPlace(holdings), today: today))
  }

  @Test("investment places show their holdings' value (D-038)")
  func investmentValues() async throws {
    let model = AccountsModel(api: MockNettAPI(), today: today)
    await model.load()
    let savings = try #require(model.groups.last)
    #expect(savings.key == .savings)
    let fund = try #require(savings.rows.first { $0.id == SampleData.Ids.moneyMarket })
    #expect(fund.figure == .balance([lkr(51_234_567)], estimated: false))
    #expect(fund.detail == "Money market fund")
  }

  @Test("a failed load keeps what was shown and reports the error")
  func failedLoad() async {
    let api = MockNettAPI()
    let model = AccountsModel(api: api, today: today)
    await model.load()
    let shown = model.groups
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.loadError == .offline)
    #expect(model.groups == shown)
  }

  @Test("a cancelled load shows no error")
  func cancelledLoad() async {
    let model = AccountsModel(api: MockNettAPI(latency: .seconds(30)), today: today)
    let task = Task { await model.load() }
    task.cancel()
    await task.value
    #expect(model.loadError == nil && !model.isLoading)
    let detail = AccountDetailModel(accountId: SampleData.Ids.comBank, api: MockNettAPI(latency: .seconds(30)), today: today)
    let detailTask = Task { await detail.load() }
    detailTask.cancel()
    await detailTask.value
    #expect(detail.loadError == nil)
  }

  @Test("detail: figure, Home's chips, verification, bank, recent transactions and more pages")
  func detail() async throws {
    let api = MockNettAPI()
    let model = AccountDetailModel(accountId: SampleData.Ids.comBank, api: api, today: today)
    await model.load()
    #expect(model.loadError == nil)
    let account = try #require(model.account)
    #expect(account.name == "ComBank debit")
    #expect(model.institution?.name == "Commercial Bank of Ceylon")
    #expect(model.detailLine == "Commercial Bank of Ceylon, Bank account #1234")
    guard case .balance(let balances, let estimated)? = model.figure else {
      Issue.record("expected a balance")
      return
    }
    #expect(balances == [lkr(14_250_050)])
    #expect(estimated == (account.verification.map { $0.pendingCount > 0 } ?? false))
    #expect(model.chips == HomeAccounts.chips(account, investment: nil, today: today))
    #expect(model.chips.first?.label.hasPrefix("Verified to") == true)
    #expect(model.verificationLines.first?.hasPrefix("Verified to the cent up to") == true)
    #expect(!model.offersImport)
    #expect(model.canImportStatement && model.canEdit && model.canArchive && !model.isCashPlace)
    #expect(model.aliasKinds.first == .cardLast4)
    #expect(!model.recent.isEmpty)
    let before = model.recent.count
    if model.hasMoreRecent {
      try await model.loadMoreRecent()
      #expect(model.recent.count > before)
      #expect(Set(model.recent.map(\.id)).count == model.recent.count)
    }
  }

  @Test("detail: a place known only from SMS shows movement and offers an import")
  func smsOnly() async {
    let model = AccountDetailModel(accountId: SampleData.Ids.sampath, api: MockNettAPI(), today: today)
    await model.load()
    guard case .movement(_, let since)? = model.figure else {
      Issue.record("expected movement, got \(String(describing: model.figure))")
      return
    }
    #expect(since.hasPrefix("since "))
    #expect(model.offersImport)
    #expect(model.verificationLines.last?.hasPrefix("Known only from SMS") == true)
  }

  @Test("detail: the cash wallet is countable and can't be archived; investments show value")
  func detailKinds() async {
    let cash = AccountDetailModel(accountId: SampleData.Ids.cash, api: MockNettAPI(), today: today)
    await cash.load()
    #expect(cash.isCashPlace && !cash.canArchive && cash.canEdit && !cash.canImportStatement)
    #expect(cash.aliasKinds.isEmpty)
    #expect(cash.detailLine == "Cash")
    #expect(cash.chips.first?.label.hasPrefix("Counted") == true)
    let fund = AccountDetailModel(accountId: SampleData.Ids.moneyMarket, api: MockNettAPI(), today: today)
    await fund.load()
    #expect(fund.investment?.holdingKind == .mmf)
    #expect(fund.figure == .balance([lkr(51_234_567)], estimated: false))
    #expect(fund.detailLine == "Money market fund")
  }

  @Test("detail: an unknown place reports not found")
  func detailMissing() async {
    let model = AccountDetailModel(accountId: "nowhere", api: MockNettAPI(), today: today)
    await model.load()
    #expect(model.loadError?.mockCaseName == "notFound")
    #expect(model.account == nil && model.figure == nil && model.chips.isEmpty)
  }

  @Test("detail: saving an edit, adding an alias and archiving go to the API")
  func detailWrites() async throws {
    let api = MockNettAPI()
    // An empty wallet: the server archives only places at zero.
    let wallet = try await api.createAccount(CreateAccountInput(kind: .wallet, name: "Genie", currency: "LKR"))
    let model = AccountDetailModel(accountId: wallet.id, api: api, today: today)
    await model.load()
    let updated = try await model.save(UpdateAccountInput(name: "Genie wallet"))
    #expect(updated.name == "Genie wallet" && model.account?.name == "Genie wallet")
    let message = try await model.addAlias(AccountAliasInput(kind: .payeePattern, value: "DIALOG GENIE"))
    #expect(message == #"Added payee "DIALOG GENIE""#)
    #expect(model.addedAliases.count == 1)
    try await model.archive()
    #expect(model.account?.archived == true && model.account?.isSpendable == false)
    #expect(await api.calls.suffix(3) == ["updateAccount", "addAlias", "archiveAccount"])
  }

  @Test("detail: the server's refusal to archive comes back with its message")
  func archiveRefused() async throws {
    let api = MockNettAPI()
    let model = AccountDetailModel(accountId: SampleData.Ids.comBank, api: api, today: today)
    await model.load()
    let message = "ComBank debit still has a balance of Rs 142,500.50. Move the money out or record the real balance first."
    await api.failNext(with: .invalidInput(message))
    do {
      try await model.archive()
      Issue.record("expected the archive to be refused")
    } catch {
      #expect(error == .invalidInput(message))
      #expect(error.userMessage == message)
    }
    #expect(model.account?.archived == false)
    #expect(model.archiveTitle == "Archive ComBank debit?")
    #expect(model.archiveButton == "Archive ComBank debit")
    #expect(model.archiveMessage.contains("can't bring it back"))
  }

  @Test("add account: lists institutions of the form's kind and creates the place")
  func addAccount() async throws {
    let api = MockNettAPI()
    let model = AddAccountModel(api: api)
    await model.load()
    #expect(model.options.allSatisfy { $0.kind == .bank } && model.options.count == 29)
    model.form.setKind(.wallet)
    #expect(model.options.map(\.code) == ["genie", "frimi", "paypal"])
    model.form.bankCode = "frimi"
    #expect(model.chosen?.name == "FriMi")
    model.form.name = "FriMi"
    let input = try model.form.validate().get()
    let created = try await model.create(input)
    #expect(created.kind == .wallet && created.bankCode == "frimi")
    #expect(try await api.accounts().accounts.contains { $0.id == created.id })
  }
}
