import Foundation
import Testing
@testable import NettKit

@Suite("Plan: form drafts to SetPlanInput")
@MainActor
struct PlanDraftsTests {
  private let today = LocalDate("2026-12-04")!
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  private func problem<T>(_ result: Result<T, PlacesProblem>) -> String? {
    if case .failure(let problem) = result { return problem.message }
    return nil
  }

  private func typed(_ text: String) -> AmountInput {
    var input = AmountInput(currency: "LKR")
    let pasted = input.paste(text)
    #expect(pasted)
    return input
  }

  @Test("savings: none, fixed or percent, with the outcome in the label")
  func savings() {
    var draft = SavingsDraft(.init(mode: .fixed, value: 5_000_000, fromAccountId: "a", toAccountId: "b"), currency: "LKR", decimalSeparator: ".")
    #expect(draft.primaryLabel == "Save Rs 50,000.00 each payday")
    #expect(draft.validate() == .success(.savings(.init(mode: .fixed, value: 5_000_000, fromAccountId: "a", toAccountId: "b"))))
    draft.mode = .percent
    #expect(draft.percentText == "20")
    draft.percentText = "12.5"
    #expect(draft.primaryLabel == "Save 12.5% of each payday")
    #expect(draft.validate() == .success(.savings(.init(mode: .percent, value: 1_250, fromAccountId: "a", toAccountId: "b"))))
    draft.percentText = "0"
    #expect(problem(draft.validate()) == "Type a percent from 0.01 to 100, like 20 or 12.5.")
    draft.percentText = "101"
    #expect(draft.primaryLabel == "Save savings plan")
    draft.mode = .fixed
    draft.fixed = AmountInput(currency: "LKR")
    #expect(problem(draft.validate()) == "Type the amount to save each payday.")
    draft.fixed = typed("100")
    draft.toAccountId = "a"
    #expect(problem(draft.validate()) == "Move the savings to a different account than the one it comes from.")
    draft.mode = .none
    #expect(draft.primaryLabel == "Stop saving on payday")
    #expect(draft.validate() == .success(.savings(.init(mode: .none, value: 0, fromAccountId: "a", toAccountId: "a"))))
    let percent = SavingsDraft(.init(mode: .percent, value: 2_550, fromAccountId: nil, toAccountId: nil), currency: "LKR", decimalSeparator: ".")
    #expect(percent.percentText == "25.5" && percent.fixed.isEmpty)
  }

  @Test("reserved: any amount, zero included")
  func reserved() {
    var draft = ReservedDraft(lkr(2_500_000))
    #expect(draft.primaryLabel == "Reserve Rs 25,000.00 each cycle")
    #expect(draft.validate() == .success(.reserved(amountMinor: 2_500_000)))
    draft.amount = AmountInput(currency: "LKR")
    #expect(draft.primaryLabel == "Reserve nothing each cycle")
    #expect(draft.validate() == .success(.reserved(amountMinor: 0)))
  }

  @Test("income: every field sent, cleared ones as null")
  func income() {
    let salary = PlanView.IncomeProfile(
      accountId: "s", name: "Salary", isSalary: true, payerPattern: "SAMPLE EMPLOYER", expected: lkr(25_000_000), expectedDay: 25)
    var draft = IncomeDraft(salary, currency: "LKR")
    #expect(draft.primaryLabel == "Save Salary")
    #expect(
      draft.validate()
        == .success(
          .income(.init(accountId: "s", name: "Salary", isSalary: true, payerPattern: .value("SAMPLE EMPLOYER"), expectedMinor: .value(25_000_000), expectedDay: .value(25)))))
    draft.payerPattern = " "
    draft.expected = AmountInput(currency: "LKR")
    draft.expectedDay = nil
    #expect(
      draft.validate()
        == .success(.income(.init(accountId: "s", name: "Salary", isSalary: true, payerPattern: .null, expectedMinor: .null, expectedDay: .null))))
    draft.payerPattern = "x"
    #expect(problem(draft.validate()) == "The payer is 2 to 80 characters of the statement description.")
    draft.payerPattern = ""
    draft.expectedDay = 32
    #expect(problem(draft.validate()) == "The expected day is 1 to 31.")
    var new = IncomeDraft(nil, currency: "LKR")
    #expect(new.primaryLabel == "Add income")
    #expect(problem(new.validate()) == "Give the income a name, like Salary.")
    new.name = "Rent in"
    #expect(new.primaryLabel == "Add Rent in" && new.savedMessage == "Saved Rent in")
  }

  @Test("caps: a category and an amount; removing and restoring")
  func caps() {
    var draft = CapDraft(existing: nil, currency: "LKR")
    #expect(problem(draft.validate()) == "Choose a category.")
    draft.categoryId = "g"
    #expect(problem(draft.validate()) == "Type the cap for each cycle.")
    #expect(draft.primaryLabel(categoryName: "Groceries") == "Save cap")
    draft.amount = typed("40,000")
    #expect(draft.primaryLabel(categoryName: "Groceries") == "Cap Groceries at Rs 40,000.00")
    #expect(draft.validate() == .success(.cap(categoryId: "g", capMinor: 4_000_000)))
    let cap = PlanView.Cap(categoryId: "g", name: "Groceries", cap: lkr(4_000_000), spent: lkr(0))
    let existing = CapDraft(existing: cap, currency: "LKR")
    #expect(existing.categoryId == "g" && existing.amount.minor == 4_000_000)
    #expect(CapDraft.removal(cap) == .cap(categoryId: "g", capMinor: nil))
    #expect(CapDraft.restore(cap) == .cap(categoryId: "g", capMinor: 4_000_000))
    #expect(CapDraft.removedMessage(cap) == "Removed the Groceries cap")
  }

  @Test("goals: fixed or per unit, deposit share and target date")
  func newGoals() {
    var draft = GoalDraft(nil, currency: "LKR", today: today, decimalSeparator: ".")
    #expect(draft.primaryLabel == "Add goal")
    #expect(problem(draft.validate()) == "Give the goal a name.")
    draft.name = "Laptop"
    #expect(problem(draft.validate()) == "Type the target amount.")
    draft.target = typed("450,000")
    #expect(draft.primaryLabel == "Add Laptop" && draft.savedMessage == "Added Laptop")
    #expect(draft.validate() == .success(.goal(GoalInput(name: "Laptop", currency: "LKR", targetMode: .fixed, targetMinor: 45_000_000))))
    draft.depositText = "0"
    #expect(problem(draft.validate()) == "The deposit share is a percent from 0.01 to 100, like 25.")
    draft.depositText = "25"
    draft.hasTargetDate = true
    draft.targetDate = LocalDate("2027-09-30")!
    #expect(
      draft.validate()
        == .success(.goal(GoalInput(name: "Laptop", currency: "LKR", targetMode: .fixed, targetMinor: 45_000_000, depositBps: .value(2_500), targetDate: .value("2027-09-30")))))
    draft.mode = .perUnit
    #expect(problem(draft.validate()) == "Name the unit in up to 20 characters, like perch.")
    draft.unitLabel = "perch"
    #expect(problem(draft.validate()) == "Type how many units, like 15 or 2.5.")
    draft.quantityText = "15"
    #expect(problem(draft.validate()) == "Type the price per unit.")
    draft.unitPrice = typed("1,500,000")
    #expect(
      draft.validate()
        == .success(
          .goal(GoalInput(name: "Laptop", currency: "LKR", targetMode: .perUnit, unitLabel: "perch", unitPriceMinor: 150_000_000, quantityMilli: 15_000, depositBps: .value(2_500), targetDate: .value("2027-09-30")))))
  }

  @Test("editing a goal keeps its id and clears fields with explicit nulls")
  func editGoals() throws {
    var gold = try #require(SampleData.planScreen.goals.first { $0.id == SampleData.Ids.goldGoal })
    gold.depositBps = 2_500
    var draft = GoalDraft(gold, currency: "LKR", today: today, decimalSeparator: ".")
    #expect(draft.mode == .perUnit && draft.unitLabel == "sovereign" && draft.quantityText == "2" && draft.depositText == "25")
    #expect(draft.hasTargetDate && draft.targetDate.description == "2027-04-30")
    #expect(draft.primaryLabel == "Save changes" && draft.savedMessage == "Saved Gold")
    draft.depositText = ""
    draft.hasTargetDate = false
    guard case .success(.goal(let input)) = draft.validate() else {
      Issue.record("expected a goal")
      return
    }
    #expect(input.id == SampleData.Ids.goldGoal && input.depositBps == .null && input.targetDate == .null)
    let laptop = try #require(SampleData.planScreen.goals.first { $0.id == SampleData.Ids.laptopGoal })
    let fixed = GoalDraft(laptop, currency: "LKR", today: today, decimalSeparator: ".")
    #expect(fixed.mode == .fixed && fixed.target.minor == 45_000_000)
    guard case .success(.goal(let unchanged)) = fixed.validate() else {
      Issue.record("expected a goal")
      return
    }
    #expect(unchanged.depositBps == nil, "no deposit before, none sent")
  }

  @Test("prices: up to six decimals, today's date, manual; the button names the price")
  func prices() {
    var draft = PriceDraft(holdingId: "h", holdingName: "SAMPLE MMF", currency: "LKR", decimalSeparator: ".")
    #expect(problem(draft.validate(today: today)) == "Type the price per unit, up to six decimals, like 35.4554.")
    #expect(draft.primaryLabel == "Save price")
    draft.text = "0"
    #expect(problem(draft.validate(today: today)) != nil)
    draft.text = "35.4554"
    #expect(draft.validate(today: today) == .success(.holdingPrice(.init(holdingId: "h", priceMicro: 35_455_400, asOf: "2026-12-04", source: .manual))))
    #expect(draft.primaryLabel == "Set SAMPLE MMF to Rs 35.4554 a unit")
  }

  @Test("a decimal comma region: the comma is the decimal mark, never grouping (×10,000)")
  func commaRegion() {
    var price = PriceDraft(holdingId: "h", holdingName: "SAMPLE MMF", currency: "LKR", decimalSeparator: ",")
    price.text = "35,4554"
    #expect(price.validate(today: today) == .success(.holdingPrice(.init(holdingId: "h", priceMicro: 35_455_400, asOf: "2026-12-04", source: .manual))))
    #expect(price.primaryLabel == "Set SAMPLE MMF to Rs 35.4554 a unit")
    price.text = "1.234,5"
    #expect(price.primaryLabel == "Set SAMPLE MMF to Rs 1234.5 a unit")
    price.text = "35.4554"
    #expect(problem(price.validate(today: today)) != nil, "a point here is grouping, and 4554 is not a group")
    #expect(price.primaryLabel == "Save price")

    var dot = PriceDraft(holdingId: "h", holdingName: "SAMPLE MMF", currency: "LKR", decimalSeparator: ".")
    dot.text = "35,4554"
    #expect(problem(dot.validate(today: today)) != nil, "refused, never read as 354554")

    var goal = GoalDraft(nil, currency: "LKR", today: today, decimalSeparator: ",")
    goal.name = "Land"
    goal.mode = .perUnit
    goal.unitLabel = "perch"
    goal.quantityText = "2,5"
    goal.unitPrice = typed("1,500,000")
    goal.depositText = "12,5"
    guard case .success(.goal(let input)) = goal.validate() else {
      Issue.record("expected a goal")
      return
    }
    #expect(input.quantityMilli == 2_500 && input.depositBps == .value(1_250))
    #expect(goal.perUnitSummary == "2.5 perch at Rs 1,500,000.00 each")

    var savings = SavingsDraft(.init(mode: .percent, value: 2_550, fromAccountId: nil, toAccountId: nil), currency: "LKR", decimalSeparator: ",")
    #expect(savings.percentText == "25,5", "an existing value is shown as the region writes it")
    #expect(savings.primaryLabel == "Save 25.5% of each payday")
    savings.percentText = "12,5"
    #expect(savings.validate() == .success(.savings(.init(mode: .percent, value: 1_250, fromAccountId: nil, toAccountId: nil))))
  }

  @Test("an existing goal in a comma region saves back unchanged")
  func commaRegionRoundTrip() throws {
    var gold = try #require(SampleData.planScreen.goals.first { $0.id == SampleData.Ids.goldGoal })
    gold.quantityMilli = 2_500
    gold.depositBps = 1_250
    let draft = GoalDraft(gold, currency: "LKR", today: today, decimalSeparator: ",")
    #expect(draft.quantityText == "2,5" && draft.depositText == "12,5")
    guard case .success(.goal(let input)) = draft.validate() else {
      Issue.record("expected a goal")
      return
    }
    #expect(input.quantityMilli == 2_500 && input.depositBps == .value(1_250))
  }

  @Test("projects: a name and an optional budget; editing can clear the budget")
  func projects() {
    var draft = ProjectDraft(nil, currency: "LKR")
    #expect(problem(draft.validate()) == "Give the project a name.")
    draft.name = "Roof repair"
    #expect(draft.primaryLabel == "Add Roof repair")
    #expect(draft.validate() == .success(.project(.init(name: "Roof repair"))))
    draft.budget = typed("150,000")
    #expect(draft.validate() == .success(.project(.init(name: "Roof repair", budgetMinor: .value(15_000_000)))))
    let existing = PlanView.Project(id: "p", name: "Home office", status: .active, budget: lkr(15_000_000), spent: lkr(0))
    var edit = ProjectDraft(existing, currency: "LKR")
    edit.budget = AmountInput(currency: "LKR")
    edit.status = .done
    #expect(edit.validate() == .success(.project(.init(id: "p", name: "Home office", budgetMinor: .null, status: .done))))
    #expect(edit.primaryLabel == "Save changes" && edit.savedMessage == "Saved Home office")
  }

  @Test("shared bills: everyone shares by default; weights, pattern and category checked")
  func sharedBills() {
    let people = [NamedRef(id: "ama", name: "Ama"), NamedRef(id: "kamal", name: "Kamal")]
    var draft = SharedBillDraft(nil, people: people)
    #expect(draft.weights == ["ama": 1, "kamal": 1] && draft.myWeight == 1)
    #expect(problem(draft.validate(people: people)) == "Give the bill a name.")
    draft.name = "Internet"
    draft.pattern = "s"
    #expect(problem(draft.validate(people: people)) == "Type 2 to 120 characters of the description, as the SMS or statement shows it.")
    draft.pattern = " sample   telco "
    #expect(problem(draft.validate(people: people)) == "Choose the category for your share.")
    draft.categoryId = "u"
    draft.weights["kamal"] = 100
    #expect(problem(draft.validate(people: people)) == "Shares are whole numbers from 0 to 99.")
    draft.weights = ["ama": 0, "kamal": 0]
    #expect(problem(draft.validate(people: people)) == "Share it with at least one person.")
    draft.weights = ["ama": 2, "kamal": 0]
    #expect(
      draft.validate(people: people)
        == .success(.sharedBill(SharedBillTemplateInput(name: "Internet", matchPattern: "SAMPLE TELCO", myCategoryId: "u", myWeight: 1, shares: [PersonShare(personId: "ama", weight: 2)]))))
    #expect(draft.primaryLabel == "Add Internet")
  }

  @Test("editing a shared bill keeps its id, place and weights")
  func editSharedBill() {
    let people = [NamedRef(id: SampleData.Ids.ama, name: "Ama"), NamedRef(id: SampleData.Ids.kamal, name: "Kamal")]
    let water = SampleData.planScreen.plan.sharedBills[0]
    let draft = SharedBillDraft(water, people: people)
    #expect(draft.weights == [SampleData.Ids.ama: 1, SampleData.Ids.kamal: 0])
    #expect(
      draft.validate(people: people)
        == .success(
          .sharedBill(
            SharedBillTemplateInput(
              id: water.id, name: "Water", matchPattern: "SAMPLE WATER BOARD", accountId: .null, myCategoryId: SampleData.Ids.utilities,
              myWeight: 1, shares: [PersonShare(personId: SampleData.Ids.ama, weight: 1)], active: true))))
  }

  @Test("editing a shared bill keeps an archived person's share unchanged (review-28)")
  func editKeepsArchivedShare() {
    // Archived people are not in the picker, but the engine keeps splitting to them: renaming the
    // bill must never rewrite who owes what.
    let people = [NamedRef(id: SampleData.Ids.ama, name: "Ama"), NamedRef(id: SampleData.Ids.kamal, name: "Kamal")]
    var water = SampleData.planScreen.plan.sharedBills[0]
    water.shares.append(PersonShare(personId: "archived-person", weight: 2))
    var draft = SharedBillDraft(water, people: people)
    draft.name = "Water and sewerage"
    guard case .success(.sharedBill(let input)) = draft.validate(people: people) else {
      Issue.record("not saved")
      return
    }
    #expect(
      input.shares == [PersonShare(personId: SampleData.Ids.ama, weight: 1), PersonShare(personId: "archived-person", weight: 2)])
  }

  @Test("an archived person listed again at save time keeps their old weight, not 0")
  func retainedPersonListedLater() {
    let picker = [NamedRef(id: SampleData.Ids.ama, name: "Ama"), NamedRef(id: SampleData.Ids.kamal, name: "Kamal")]
    var water = SampleData.planScreen.plan.sharedBills[0]
    water.shares.append(PersonShare(personId: "archived-person", weight: 2))
    let draft = SharedBillDraft(water, people: picker)
    let later = picker + [NamedRef(id: "archived-person", name: "Nimal")]
    #expect(
      draft.shares(people: later)
        == [PersonShare(personId: SampleData.Ids.ama, weight: 1), PersonShare(personId: "archived-person", weight: 2)])
  }

  @Test("the plan model saves a section and reads the plan again")
  func model() async throws {
    let api = MockNettAPI()
    let model = PlanModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.loadError == nil && model.screen != nil)
    #expect(model.currency == "LKR")
    #expect(model.savingsSentence == "Rs 50,000.00 each payday, from ComBank debit to Sampath savings.")
    #expect(model.moneyPlaces.contains { $0.id == SampleData.Ids.comBank })
    #expect(model.categories.map(\.name) == model.categories.map(\.name).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending })
    #expect(!model.uncappedCategories.contains { $0.id == SampleData.Ids.groceries })
    #expect(model.people.map(\.name) == ["Ama", "Kamal", "Nimal"])
    #expect(model.names[SampleData.Ids.ama] == "Ama")
    try await model.save(.cap(categoryId: SampleData.Ids.health, capMinor: 1_000_000))
    #expect(model.screen?.plan.caps.contains { $0.categoryId == SampleData.Ids.health } == true)
    let calls = await api.calls
    #expect(calls.dropLast(2).last == "setPlan")
    #expect(calls.suffix(2).sorted() == ["accounts", "plan"], "the plan and its lists are read again")
  }

  @Test("the savings decision confirms the proposal once")
  func decision() async throws {
    let api = MockNettAPI()
    let model = PlanModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.savingsProposal?.confirmLabel == "Move Rs 50,000.00 to Sampath savings")
    try await model.decide(.confirm)
    #expect(model.savingsProposal == nil)
    #expect(model.screen?.safeToSpend.cycle?.savings?.status == .confirmed)
    try await model.decide(.skip)
    #expect(await api.calls.filter { $0 == "setPlan" }.count == 1, "nothing left to decide")
  }

  @Test("a refused save keeps the plan and reports the server's message")
  func refusedSave() async {
    let api = MockNettAPI()
    let model = PlanModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    let before = model.screen
    do {
      try await model.save(.cap(categoryId: "nowhere", capMinor: 5))
      Issue.record("expected a refusal")
    } catch {
      #expect(error.mockCaseName == "notFound")
    }
    #expect(model.screen == before && !model.isSaving)
  }
}
