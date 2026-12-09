import Foundation
import Testing
@testable import NettKit

@Suite("Screen models decode the contract shapes")
struct ScreenModelTests {
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  @Test("HomeView: safe to spend, accounts, the queue, cycle spending and the profile")
  func home() throws {
    let home = try ModelFixture.decode(HomeView.self, "home")
    #expect(home.safeToSpend.today == lkr(245_000))
    #expect(home.safeToSpend.overBy == nil)
    let cycle = try #require(home.safeToSpend.cycle)
    #expect(cycle.daysLeft == 21 && cycle.startsOn == "2026-11-25")
    #expect(cycle.savings?.status == .confirmed)
    #expect(cycle.remaining == lkr(5_149_950))

    #expect(home.accounts.map(\.kind) == [.bank, .cash, .investment])
    #expect(home.holdings.map(\.accountId) == [home.accounts[2].id], "an investment place's holding (D-038)")
    #expect(home.holdings.first?.value == lkr(12_500_000) && home.holdings.first?.kind == .mmf)
    let bank = home.accounts[0]
    #expect(bank.verification?.verifiedAsOf == "2026-11-28")
    #expect(bank.verification?.pendingCount == 7)
    #expect(bank.verification?.balanceKnown == true)
    #expect(home.accounts[1].systemRole == .cashWallet && home.accounts[1].lastCountedOn == "2026-12-01")
    #expect(home.accounts[2].valueAsOf == "2026-11-28" && home.accounts[2].icon == "chart.line.uptrend.xyaxis")

    let group = try #require(home.queue.groups.first)
    #expect(group.id == "merchant:SAMPLE CAFE" && group.count == 12)
    #expect(group.bestOption?.label == "Eating out")
    #expect(group.options.last?.action == .somethingElse)
    #expect(group.sample.first?.amount == lkr(-120_000))
    #expect(home.queue.singles.first?.kind == .cashCount)
    #expect(home.queue.progress == ReviewProgress(taught: 3, total: 9))
    #expect(home.queue.openCount == 2)

    let spending = try #require(home.cycleSpending)
    #expect(spending.groups.map(\.capUsedBps) == [8_000, nil])
    #expect(spending.groups[1].cap == nil)
    #expect(home.profile.timeZone == "Asia/Colombo" && !home.profile.isDemo)
    #expect(try ModelFixture.roundTrip(home) == home)
  }

  @Test("TransactionDetail: list fields, lines, every evidence kind, links, events and the rule")
  func transactionDetail() throws {
    let detail = try ModelFixture.decode(TransactionDetail.self, "transaction-detail")
    #expect(detail.occurredAt == (try ModelFixture.instant("2026-11-16T00:42:00Z")))
    #expect(detail.original == Money(minor: 350, currency: "USD"))
    #expect(detail.fxRatePpm == 346_000_000)
    #expect(detail.lines.map(\.clearState) == [.cleared, nil])
    #expect(detail.lines[1].accountKind == .expense)

    let contents = detail.evidence.map(\.content)
    guard case .sms(let sms) = contents[0] else { Issue.record("not sms"); return }
    #expect(sms.sender == "COMBANK" && sms.text.hasPrefix("Dear Cardholder"))
    guard case .statementRow(let row) = contents[1] else { Issue.record("not a row"); return }
    #expect(row.seq == 14 && row.valueDate == "2026-11-16" && row.balance == lkr(14_250_050))
    #expect(contents[2] == .receipt(EvidenceView.Photo(url: "https://example.invalid/receipts/r1.jpg?token=synthetic", mimeType: "image/jpeg")))
    #expect(detail.evidence[2].note == "Annual plan")
    #expect(contents[3] == .other(.unknown("voice_note")))

    #expect(detail.links.first?.kind == .feeOf && detail.links.first?.direction == .to)
    #expect(detail.events.first?.kind == .declined && detail.events.first?.accountName == "Sampath debit")
    #expect(detail.rule?.summary.contains("EXAMPLEHOST.COM") == true)
    #expect(detail.reviewReason == nil && detail.questionId == nil)

    let item = detail.listItem
    #expect(item.id == detail.id && item.amount == detail.amount && item.counterpartLabel == "Subscriptions")
    #expect(try ModelFixture.roundTrip(detail) == detail)
  }

  @Test("an evidence row whose payload is missing reads as other, not a crash")
  func evidenceWithoutPayload() throws {
    let json = #"{"id":"e1","role":"sms","createdAt":"2026-11-16T00:00:00Z"}"#
    let evidence = try JSONDecoder.nett.decode(EvidenceView.self, from: Data(json.utf8))
    #expect(evidence.content == .other(.sms))
    let receipt = EvidenceView(id: "e2", role: .receipt, createdAt: .now)
    #expect(receipt.content == .receipt(nil))
  }

  @Test("ProfileView: onboarding flags, trackFrom, unknown fields ignored, trackFrom optional")
  func profile() throws {
    let profile = try ModelFixture.decode(ProfileView.self, "profile")
    #expect(profile.trackFrom == "2026-08-01")
    #expect(profile.onboarding.steps == SetupSteps(accountsDone: true, shortcutDone: true, firstImportDone: false, agentDone: false))
    #expect(profile.onboarding.continued.shortcutDone == false)
    #expect(profile.cashCheckWeekday == 0 && profile.digestHour == 20 && profile.pushThresholdMajor == 5_000)

    var object = try #require(try JSONSerialization.jsonObject(with: ModelFixture.data("profile")) as? [String: Any])
    object.removeValue(forKey: "trackFrom")
    object["email"] = NSNull()
    let older = try JSONDecoder.nett.decode(ProfileView.self, from: JSONSerialization.data(withJSONObject: object))
    #expect(older.trackFrom == nil && older.email == nil)
    #expect(try ModelFixture.roundTrip(profile) == profile)
  }

  @Test("ProfilePatch sends only what changed, and null to clear the name")
  func profilePatch() throws {
    #expect(try ModelFixture.encodedObject(ProfilePatch(digestHour: 7)) as NSDictionary == ["digestHour": 7])
    let clear = try ModelFixture.encodedObject(ProfilePatch(displayName: .null))
    #expect(clear["displayName"] is NSNull && clear.count == 1)
  }

  @Test("a held import: the reason with its numbers, and a self-check without a failure")
  func heldImport() throws {
    let result = try ModelFixture.decode(ImportResult.self, "import-held")
    #expect(result.status == .held)
    #expect(result.difference == lkr(-30_000))
    #expect(result.selfCheck == SelfCheckResult(ok: true, rowsChecked: 42, failure: nil))
    guard case .closingMismatch(let mismatch) = result.heldReason else { Issue.record("wrong reason"); return }
    #expect(mismatch.ledgerClosing == lkr(10_015_000) && mismatch.suspects.count == 1)
    #expect(result.heldReason?.message?.hasSuffix("doesn't add up.") == true)
    #expect(result.previousImportId == nil && result.summary == nil)
    #expect(try ModelFixture.roundTrip(result) == result)
  }

  @Test("ImportStatusView: a reconciled import, a duplicate file with a row-balance failure, place status")
  func importStatus() throws {
    let status = try JSONDecoder.nett.decode(ImportStatusView.self, from: ModelFixture.member("importStatus", of: "access"))
    #expect(status.trackFrom == "2026-11-01")
    #expect(status.imports.map(\.status) == [.reconciled, .duplicateFile])
    #expect(status.imports[0].summary?.matchedEstimates == 48 && status.imports[0].verifiedAsOf == "2026-11-28")
    #expect(status.imports[0].summary?.beforeStart == 0)
    #expect(status.imports[1].importId == nil && status.imports[1].previousImportId != nil)
    guard case .rowBalance(let failure) = status.imports[1].selfCheck?.failure else { Issue.record("no failure"); return }
    #expect(failure.seq == 12 && failure.difference == lkr(10_000))
    #expect(status.accounts.first?.pendingCount == 7)
    #expect(try ModelFixture.roundTrip(status) == status)
  }

  @Test("PlanScreen: plan sections, an unknown project status kept, goals and holdings")
  func planScreen() throws {
    let screen = try ModelFixture.decode(PlanScreen.self, "plan-screen")
    #expect(screen.plan.savings.mode == .fixed && screen.plan.savings.value == 5_000_000)
    #expect(screen.plan.incomeProfiles.first?.expectedDay == 25)
    #expect(screen.plan.caps.first?.spent == lkr(3_200_000))
    #expect(screen.plan.projects.first?.status == .unknown("paused"))
    let bill = try #require(screen.plan.sharedBills.first)
    #expect(bill.hitCount == 4 && bill.accountId == nil)
    #expect(bill.template.accountId == .null && bill.template.id == bill.id)
    #expect(screen.safeToSpend.provisional && screen.safeToSpend.cycle == nil)
    #expect(screen.safeToSpend.overBy == lkr(1_240_100))
    #expect(screen.goals.first?.progressBps == 2_667 && screen.goals.first?.onTrack == nil)
    #expect(screen.holdings.first?.kind == .mmf && screen.holdings.first?.priceStale == true)
    #expect(try ModelFixture.roundTrip(screen) == screen)
  }

  @Test("AccountsView: an unknown kind and role survive a round trip; several currencies")
  func accounts() throws {
    let view = try ModelFixture.decode(AccountsView.self, "accounts")
    #expect(view.accounts[0].kind == .unknown("crypto_wallet"))
    #expect(view.accounts[0].systemRole == .unknown("brand_new_role"))
    #expect(view.accounts[1].balances == [lkr(-4_567_800), Money(minor: -1_299, currency: "USD")])
    #expect(view.accounts[1].verification?.balanceKnown == false)
    #expect(view.people == [NamedPlace(id: "p1000000-0000-4000-8000-000000000001", name: "Ama")])
    #expect(view.categories.map(\.systemRole) == [nil, .uncategorised])
    #expect(view.incomeSources.map(\.systemRole) == [nil, .interest])
    let encoded = try ModelFixture.encodedObject(view)
    let accounts = try #require(encoded["accounts"] as? [[String: Any]])
    #expect(accounts[0]["kind"] as? String == "crypto_wallet")
    #expect(try ModelFixture.roundTrip(view) == view)
  }

  @Test("RuleView: actions, an unknown match op and origin, undone rules")
  func rules() throws {
    let rules = try ModelFixture.decode([RuleView].self, "rules")
    #expect(rules[0].action == .classify(.categorize(categoryId: "b1000000-0000-4000-8000-000000000002")))
    #expect(rules[0].matchOp == .equals && rules[0].direction == .debit && rules[0].createdVia == .answer)
    #expect(rules[1].matchOp == .unknown("regex") && rules[1].createdVia == .unknown("import"))
    #expect(rules[1].undoneAt != nil && !rules[1].active && rules[1].lastHitAt == nil)
    #expect(try ModelFixture.roundTrip(rules) == rules)
  }

  @Test("agents, created secrets, devices and the audit log")
  func access() throws {
    let agents = try JSONDecoder.nett.decode(AgentsView.self, from: ModelFixture.member("agents", of: "access"))
    #expect(agents.tokens.first?.scope == .read && agents.grants.first?.scope == .readWrite)
    #expect(agents.grants.first?.clientName == "Sample Assistant")

    let token = try JSONDecoder.nett.decode(
      CreatedSecret<AgentTokenView>.self, from: ModelFixture.member("createdToken", of: "access"))
    #expect(token.item.expiresAt == (try ModelFixture.instant("2027-01-02T08:00:00Z")))
    #expect(token.token.hasPrefix(token.item.tokenPrefix))

    let device = try JSONDecoder.nett.decode(CreatedDevice.self, from: ModelFixture.member("createdDevice", of: "access"))
    #expect(device.item.name == "iPhone 14 Pro" && device.item.smsCount == 0 && device.item.revokedAt == nil)

    let audit = try JSONDecoder.nett.decode([AuditEntryView].self, from: ModelFixture.member("audit", of: "access"))
    #expect(audit.map(\.id) == [9_001, 9_000])
    #expect(audit[0].actorType == .web && audit[0].outcome == .ok)
    #expect(audit[1].actorType == .unknown("robot") && audit[1].outcome == .unknown("throttled"))
    #expect(try ModelFixture.roundTrip(audit) == audit)
  }

  @Test("InstitutionView points at the bundled logo by code, or a monogram")
  func institutionLogo() {
    let combank = InstitutionView(
      code: "combank", name: "Commercial Bank of Ceylon", shortCode: "COMBANK", kind: .bank, aliases: [],
      logo: "combank.png", support: .smsAndStatements)
    let amana = InstitutionView(
      code: "amana", name: "Amana Bank", shortCode: "AMANA", kind: .bank, aliases: [], logo: nil, support: .manual)
    #expect(combank.logoAssetName == "Institutions/combank" && combank.id == "combank")
    #expect(amana.logoAssetName == nil)
  }
}
