import Foundation
import Testing
@testable import NettKit

@Suite("Sample data covers every screen")
struct SampleDataTests {
  @Test("the institutions equal core's list, support badges included (no drift)")
  func institutionsMatchCore() throws {
    struct Export: Decodable { let institutions: [InstitutionView] }
    let exported = try ModelFixture.decode(Export.self, "institutions").institutions
    #expect(exported.count == 32)
    #expect(SampleData.institutions == exported)
    #expect(SampleData.institutions.filter { $0.support == .smsAndStatements }.map(\.code) == ["combank", "sampath"])
  }

  @Test("now is 3 Dec 2026, 10:30 in Colombo, and ids are UUID-shaped")
  func clockAndIds() {
    #expect(Instant.format(SampleData.now) == "2026-12-03T05:00:00.000Z")
    #expect(SampleData.uuid("a1", 7) == "a1000000-0000-4000-8000-000000000007")
    #expect(UUID(uuidString: SampleData.Ids.comBank) != nil)
  }

  @Test("Home: every kind of place, every kind of freshness, a positive safe-to-spend")
  func home() async throws {
    let home = try await MockNettAPI().home(queueLimit: nil)
    let kinds = Set(home.accounts.map(\.kind))
    #expect(kinds.isSuperset(of: [.bank, .creditCard, .cash, .wallet, .investment]))
    #expect(home.accounts.allSatisfy { !$0.archived })
    #expect(home.accounts.contains { $0.verification?.balanceKnown == true && $0.verification?.verifiedAsOf != nil })
    #expect(home.accounts.contains { $0.verification?.balanceKnown == false })
    #expect(home.accounts.contains { $0.verification?.pendingCount ?? 0 > 0 })
    #expect(home.accounts.first { $0.kind == .cash }?.lastCountedOn == "2026-11-24")
    #expect(home.accounts.filter { $0.kind == .investment }.allSatisfy { $0.valueAsOf != nil })
    let safe = home.safeToSpend
    let cycle = try #require(safe.cycle)
    #expect(safe.today.minor > 0 && safe.overBy == nil && !safe.provisional)
    #expect(cycle.daysLeft == 22 && cycle.startsOn == "2026-11-25" && cycle.endsOn == "2026-12-24")
    let income = try #require(cycle.income)
    let savings = try #require(cycle.savings)
    #expect(cycle.remaining.minor == income.minor - savings.proposed.minor - cycle.reserved.minor - cycle.spentPersonal.minor)
    #expect(cycle.spentToday.minor == 120_000)
    #expect(home.cycleSpending?.groups.isEmpty == false)
    #expect(home.queue.groups.count <= 6 && home.profile.timeZone == "Asia/Colombo")
  }

  @Test("Questions: two merchant groups, progress, and a single of every other kind")
  func questions() async throws {
    let queue = try await MockNettAPI().reviewQueue(limit: nil)
    #expect(queue.groups.map(\.label) == ["SAMPLE CAFE", "SAMPLE FOOD APP"])
    #expect(queue.groups.map(\.count) == [5, 3])
    #expect(queue.groups[0].total == Money(minor: 555_000, currency: "LKR"))
    #expect(queue.groups[0].sample.count == 3 && queue.groups[0].firstDate < queue.groups[0].lastDate)
    #expect(queue.progress == ReviewProgress(taught: 1, total: 3))
    let kinds = Set(queue.singles.map(\.kind))
    #expect(kinds == [.transferOrSpend, .feePattern, .neverPosted, .routeAccount, .cashCount, .savingsTransfer])
    #expect(queue.singles.allSatisfy { $0.bestOption != nil })
  }

  @Test("Timeline: three weeks, every source of evidence, both banks' texts, balanced lines")
  func timeline() async throws {
    let api = MockNettAPI()
    let details = try await MockCheck.allTransactions(api)
    #expect(details.count >= 55)
    let dates = details.map(\.purchaseDate)
    #expect(dates.min() == "2026-11-12" && dates.max() == "2026-12-03")
    #expect(dates == dates.sorted(by: >))
    let roles = Set(details.flatMap(\.evidence).map(\.role))
    #expect(roles == [.sms, .statementRow, .receipt, .manual])
    let senders = Set(details.flatMap(\.evidence).compactMap(\.sms?.sender))
    #expect(senders == ["COMBANK", "SAMPATHTXN"])
    #expect(details.contains { $0.evidence.contains { $0.sms?.text.hasSuffix("Get protected -Do not Share OTP") == true } })
    #expect(Set(details.map(\.state)) == [.estimated, .confirmed, .needsReview])
    #expect(details.contains { $0.original?.currency == "USD" && $0.fxRatePpm == 346_000_000 })
    #expect(details.contains { $0.events.first?.kind == .declined })
    #expect(details.contains { $0.links.contains { $0.kind == .feeOf } } && details.contains { $0.links.contains { $0.kind == .refundOf } })
    #expect(MockCheck.balanced(details))
    let smsTexts = details.flatMap(\.evidence).compactMap(\.sms?.text)
    #expect(!smsTexts.contains { $0.localizedCaseInsensitiveContains("OTP:") })
  }

  @Test("People, plan, rules, devices, agents, imports and the audit log all have content")
  func everythingElse() async throws {
    let api = MockNettAPI()
    let people = try await api.people()
    #expect(people.contains { ($0.balances.first?.minor ?? 0) > 0 } && people.contains { ($0.balances.first?.minor ?? 0) < 0 })
    let plan = try await api.plan()
    #expect(!plan.plan.caps.isEmpty && !plan.plan.sharedBills.isEmpty && !plan.plan.projects.isEmpty)
    #expect(plan.plan.caps.allSatisfy { $0.spent.minor > 0 })
    #expect(plan.goals.contains { $0.unitLabel != nil } && plan.holdings.contains { $0.priceStale })
    let rules = try await api.rules()
    #expect(rules.contains { $0.active && $0.hitCount == 4 } && rules.contains { !$0.active && $0.undoneAt != nil })
    let devices = try await api.devices()
    #expect(devices.contains { $0.revokedAt == nil } && devices.contains { $0.revokedAt != nil })
    let agents = try await api.agents()
    #expect(agents.tokens.count == 1 && agents.grants.count == 1)
    let imports = try await api.imports(limit: nil)
    #expect(Set(imports.imports.map(\.status)) == [.reconciled, .held])
    #expect(imports.accounts.contains { $0.pendingCount > 0 })
    #expect(try await api.audit(limit: nil, before: nil).count == 7)
    #expect(try await api.institutions().count == 32)
    #expect(try await api.me().displayName == "Dilani")
  }

  @Test("preview values equal what the mock serves at the start")
  func previewValues() async throws {
    let api = MockNettAPI()
    #expect(SampleData.home == (try await api.home(queueLimit: nil)))
    #expect(SampleData.reviewQueue == (try await api.reviewQueue(limit: nil)))
    #expect(SampleData.planScreen == (try await api.plan()))
    #expect(SampleData.timeline == (try await api.transactions(TransactionFilter())))
    #expect(SampleData.accountsView == (try await api.accounts()))
    #expect(SampleData.importStatus == (try await api.imports(limit: nil)))
    #expect(SampleData.auditLog == (try await api.audit(limit: nil, before: nil)))
    #expect(SampleData.transactionDetails.count >= 55 && !SampleData.people.isEmpty && !SampleData.rules.isEmpty)
    #expect(!SampleData.devices.isEmpty && !SampleData.agents.tokens.isEmpty && !SampleData.spending.groups.isEmpty)
    #expect(SampleData.profile.displayName == "Dilani")
  }

  @Test("every sample response survives the app's JSON coders")
  func samplesRoundTrip() async throws {
    let api = MockNettAPI()
    let home = try await api.home(queueLimit: 20)
    #expect(try ModelFixture.roundTrip(home) == home)
    let plan = try await api.plan()
    #expect(try ModelFixture.roundTrip(plan) == plan)
    let details = try await MockCheck.allTransactions(api)
    #expect(try ModelFixture.roundTrip(details) == details)
    let rules = try await api.rules()
    #expect(try ModelFixture.roundTrip(rules) == rules)
  }
}
