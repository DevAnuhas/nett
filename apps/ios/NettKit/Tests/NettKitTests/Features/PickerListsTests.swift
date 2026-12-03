import Foundation
import Testing

@testable import NettKit

@Suite("Pickers: one rule for every list (the web's picker.ts)")
struct PickerListsTests {
  static let view = AccountsView(
    accounts: [
      Today.bank(id: "a1", name: "zeta bank"),
      AccountSummary(id: "a2", kind: .bank, name: "Old", currency: "LKR", isSpendable: false, archived: true, balances: []),
      AccountSummary(
        id: "a3", kind: .cash, name: "Cash", currency: "LKR", systemRole: .cashWallet, isSpendable: true, balances: []),
      AccountSummary(
        id: "a4", kind: .expense, name: "Unidentified", currency: nil, systemRole: .unidentified, isSpendable: false,
        balances: []),
    ],
    categories: [
      NamedPlace(id: "c1", name: "Rent"), NamedPlace(id: "c2", name: "Uncategorised", systemRole: .uncategorised),
      NamedPlace(id: "c3", name: "Cash, untracked", systemRole: .cashUntracked),
      NamedPlace(id: "c4", name: "bank fees", systemRole: .bankFees), NamedPlace(id: "c5", name: "Éating out"),
      NamedPlace(id: "c6", name: "Odd", systemRole: .unidentified),
    ],
    incomeSources: [
      NamedPlace(id: "i1", name: "Salary"), NamedPlace(id: "i2", name: "Interest", systemRole: .interest),
      NamedPlace(id: "i3", name: "Other income", systemRole: .otherIncome),
    ],
    people: [NamedPlace(id: "p2", name: "kamal"), NamedPlace(id: "p1", name: "Ama")])

  @Test("'not known yet' places never show; real system places stay; sorted by name, case and accents ignored")
  func lists() {
    let lists = PickerLists(Self.view)
    #expect(lists.categories.map(\.id) == ["c4", "c5", "c1"])
    #expect(lists.incomeSources.map(\.id) == ["i2", "i3", "i1"])
    #expect(lists.people.map(\.id) == ["p1", "p2"])
    #expect(lists.accounts.map(\.id) == ["a3", "a1"], "money places only, not archived")
  }

  @Test("every picker in the app uses it: Questions, Add, Plan, settling up")
  @MainActor
  func consumers() async throws {
    #expect(PickerData(Self.view).categories.map(\.id) == ["c4", "c5", "c1"])
    #expect(PersonModel.settlePlaces(Self.view.accounts).map(\.id) == ["a3", "a1"])
    let api = MockNettAPI()
    let plan = PlanModel(api: api)
    await plan.load()
    let names = plan.categories.map(\.name)
    #expect(!names.contains("Uncategorised") && !names.contains("Cash, untracked") && names.contains("Bank fees"))
    let add = AddEntryModel(direction: .out, api: api)
    await add.load()
    let addNames = add.options.categories.map(\.name)
    #expect(!addNames.contains("Uncategorised") && !addNames.contains("Cash, untracked") && addNames.contains("Groceries"))
  }
}
