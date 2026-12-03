import Foundation
import Testing
@testable import NettKit

@Suite("Accounts: view models over MockNettAPI")
@MainActor
struct AccountsModelTests {
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  @Test("the list groups Everyday and Savings & investments, without archived places")
  func groups() async throws {
    let model = AccountsModel(api: MockNettAPI())
    await model.load()
    #expect(model.loadError == nil && model.hasLoaded)
    #expect(model.groups.map(\.title) == ["Everyday", "Savings & investments"])
    let everyday = try #require(model.groups.first)
    #expect(Set(everyday.accounts.map(\.id)) == [
      SampleData.Ids.comBank, SampleData.Ids.sampath, SampleData.Ids.comBankCredit, SampleData.Ids.cash, SampleData.Ids.genie,
    ])
    #expect(!model.groups.flatMap(\.accounts).contains { $0.id == SampleData.Ids.oldSavings })
    // Sampath is known only from SMS: left out of the total, with a note.
    #expect(everyday.leftOut == 1)
    #expect(everyday.leftOutNote == "1 account without a statement is not in this total.")
    #expect(everyday.totals == [lkr(14_250_050 - 4_567_800 + 450_000 + 125_000)])
    #expect(model.institution(for: everyday.accounts[0])?.code == "combank")
  }

  @Test("investment places show their holdings' value (D-038)")
  func investmentValues() async throws {
    let model = AccountsModel(api: MockNettAPI())
    await model.load()
    let savings = try #require(model.groups.last)
    #expect(savings.key == .savings)
    let fund = try #require(savings.accounts.first { $0.id == SampleData.Ids.moneyMarket })
    #expect(model.shownBalances(fund) == [lkr(51_234_567)])
    #expect(model.investments[SampleData.Ids.fixedDeposit]?.holdingKind == .fixedDeposit)
    #expect(savings.leftOutNote == nil)
  }

  @Test("grouping counts many left-out places and drops empty groups")
  func groupingRules() {
    let unknown = AccountVerification(verifiedAsOf: nil, verifiedBalance: nil, pendingCount: 0, estimatedSince: nil, balanceKnown: false)
    let places = (1...2).map { index in
      AccountSummary(id: "\(index)", kind: .bank, name: "B\(index)", currency: "LKR", isSpendable: true, balances: [lkr(5)], verification: unknown)
    }
    let groups = AccountsModel.group(places)
    #expect(groups.count == 1)
    #expect(groups[0].leftOutNote == "2 accounts without a statement are not in this total.")
    #expect(groups[0].totals.isEmpty)
    #expect(AccountsModel.group([]).isEmpty)
  }

  @Test("a failed load keeps what was shown and reports the error")
  func failedLoad() async {
    let api = MockNettAPI()
    let model = AccountsModel(api: api)
    await model.load()
    let shown = model.groups
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.loadError == .offline)
    #expect(model.groups == shown)
  }

  @Test("detail: balance, verification, institution, recent transactions and more pages")
  func detail() async throws {
    let api = MockNettAPI()
    let model = AccountDetailModel(accountId: SampleData.Ids.comBank, api: api)
    await model.load()
    #expect(model.loadError == nil)
    #expect(model.account?.name == "ComBank debit")
    #expect(model.institution?.name == "Commercial Bank of Ceylon")
    #expect(model.shownBalances == [lkr(14_250_050)])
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

  @Test("detail: the cash wallet is countable and can't be archived; investments show value")
  func detailKinds() async {
    let cash = AccountDetailModel(accountId: SampleData.Ids.cash, api: MockNettAPI())
    await cash.load()
    #expect(cash.isCashPlace && !cash.canArchive && cash.canEdit && !cash.canImportStatement)
    #expect(cash.aliasKinds.isEmpty)
    let fund = AccountDetailModel(accountId: SampleData.Ids.moneyMarket, api: MockNettAPI())
    await fund.load()
    #expect(fund.investment?.holdingKind == .mmf)
    #expect(fund.shownBalances == [lkr(51_234_567)])
  }

  @Test("detail: an unknown place reports not found")
  func detailMissing() async {
    let model = AccountDetailModel(accountId: "nowhere", api: MockNettAPI())
    await model.load()
    #expect(model.loadError?.mockCaseName == "notFound")
    #expect(model.account == nil)
  }

  @Test("detail: saving an edit, adding an alias and archiving go to the API")
  func detailWrites() async throws {
    let api = MockNettAPI()
    let model = AccountDetailModel(accountId: SampleData.Ids.genie, api: api)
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
    let model = AccountDetailModel(accountId: SampleData.Ids.comBank, api: api)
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
