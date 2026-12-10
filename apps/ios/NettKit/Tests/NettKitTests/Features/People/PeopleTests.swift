import Foundation
import Testing
@testable import NettKit

@Suite("People: standings, adding people and settling up")
@MainActor
struct PeopleTests {
  private let today = LocalDate("2026-12-04")!
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  private func problem<T>(_ result: Result<T, PlacesProblem>) -> String? {
    if case .failure(let problem) = result { return problem.message }
    return nil
  }

  @Test("standings say who owes whom (web personStanding)")
  func standings() {
    let owes = PersonStanding(name: "Ama", balance: lkr(200_000))
    #expect(owes.text == "Ama owes you" && owes.amount == lkr(200_000) && owes.settles == .theyPaidMe)
    #expect(owes.sentence == "Ama owes you Rs 2,000.00")
    let owe = PersonStanding(name: "Kamal", balance: lkr(-150_000))
    #expect(owe.text == "You owe Kamal" && owe.amount == lkr(150_000) && owe.settles == .iPaidThem)
    let square = PersonStanding(name: "Nimal", balance: nil)
    #expect(square.text == "All square" && square.settles == nil && square.sentence == "All square")
  }

  @Test("sections: owes you, you owe, all square; mixed currencies appear in both")
  func sections() {
    let mixed = PersonBalance(personId: "m", name: "Mixed", balances: [lkr(5), Money(minor: -5, currency: "USD")], lastActivity: nil)
    let zero = PersonBalance(personId: "z", name: "Zero", balances: [lkr(0)], lastActivity: nil)
    let sections = PeopleSections(SampleData.people + [mixed, zero])
    #expect(sections.owesYou.map(\.name) == ["Ama", "Mixed"])
    #expect(sections.youOwe.map(\.name) == ["Kamal", "Mixed"])
    #expect(sections.allSquare.map(\.name) == ["Nimal", "Zero"])
  }

  @Test("adding a person: a name, and an optional statement name in capitals")
  func addPerson() {
    var form = AddPersonForm()
    #expect(problem(form.validate()) == "Give the person a name.")
    #expect(form.primaryLabel == "Add person")
    form.name = " Ama "
    #expect(form.validate() == .success(CreateAccountInput(kind: .person, name: "Ama", aliases: [])))
    #expect(form.primaryLabel == "Add Ama")
    form.payeePattern = "  a   perera "
    #expect(
      form.validate()
        == .success(CreateAccountInput(kind: .person, name: "Ama", aliases: [AccountAliasInput(kind: .payeePattern, value: "A PERERA")])))
    form.payeePattern = "a"
    #expect(problem(form.validate()) == "A payee pattern is 2-80 characters of the statement description")
    form.name = String(repeating: "x", count: 81)
    #expect(problem(form.validate()) == "Keep the name to 80 characters or fewer.")
  }

  @Test("the settle form starts from what is owed, either way")
  func settlePrefill() {
    let ama = SampleData.people[0]
    let form = SettleForm(person: ama, accountId: "cash", today: today)
    #expect(form.direction == .theyPaidMe && form.amount.minor == 200_000 && form.currency == "LKR")
    #expect(form.primaryLabel == "Record Rs 2,000.00 from Ama")
    #expect(form.accountLabel == "Paid into")
    let kamal = SettleForm(person: SampleData.people[1], accountId: "cash", today: today)
    #expect(kamal.direction == .iPaidThem && kamal.primaryLabel == "Record Rs 1,500.00 to Kamal")
    #expect(kamal.accountLabel == "Paid from")
    let nimal = SettleForm(person: SampleData.people[2], accountId: nil, today: today)
    #expect(nimal.amount.isEmpty && nimal.primaryLabel == "Record settlement")
    let usd = SettleForm(person: ama, currency: "USD", accountId: nil, today: today)
    #expect(usd.currency == "USD" && usd.amount.isEmpty)
    #expect(SettleForm.directionLabel(.theyPaidMe, name: "Ama") == "Ama paid me")
    #expect(SettleForm.directionLabel(.iPaidThem, name: "Ama") == "I paid Ama")
  }

  @Test("the settle sheet is titled with the words of the button that opened it")
  func settleTitle() {
    #expect(SettleForm.title(name: "Ama", settles: true) == "Settle up with Ama")
    #expect(SettleForm.title(name: "Nimal", settles: false) == "Record a payment with Nimal")
    let ama = SampleData.people[0]
    #expect(SettleForm(person: ama, accountId: nil, today: today).title == "Settle up with Ama", "Ama owes you")
    #expect(SettleForm(person: SampleData.people[1], accountId: nil, today: today).title == "Settle up with Kamal")
    #expect(
      SettleForm(person: SampleData.people[2], accountId: nil, today: today).title == "Record a payment with Nimal",
      "all square: the button read Record a payment")
    #expect(
      SettleForm(person: ama, currency: "USD", accountId: nil, today: today).title == "Record a payment with Ama",
      "nothing owed in that currency")
  }

  @Test("the settle form sends the person, amount, place, date and a trimmed note")
  func settleInput() {
    var form = SettleForm(person: SampleData.people[0], accountId: nil, today: today)
    #expect(problem(form.validate()) == "Choose where the money went.")
    form.direction = .iPaidThem
    #expect(problem(form.validate()) == "Choose where the money came from.")
    form.accountId = "acc"
    form.amount = AmountInput(currency: "LKR")
    #expect(problem(form.validate()) == "Type the amount that was paid.")
    let pasted = form.amount.paste("2,000")
    #expect(pasted)
    form.note = "  lunch "
    #expect(
      form.validate()
        == .success(
          SettlePersonInput(
            personId: SampleData.Ids.ama, amount: lkr(200_000), direction: .iPaidThem, accountId: "acc", date: "2026-12-04",
            note: "lunch")))
    #expect(form.recordedMessage(lkr(200_000)) == "You paid Ama Rs 2,000.00")
    form.direction = .theyPaidMe
    #expect(form.recordedMessage(lkr(200_000)) == "Ama paid you Rs 2,000.00")
  }

  @Test("the People list loads people and shared bills, and adds a person")
  func peopleModel() async throws {
    let api = MockNettAPI()
    let model = PeopleModel(api: api)
    await model.load()
    #expect(model.loadError == nil && model.hasLoaded)
    #expect(model.sections.owesYou.map(\.name) == ["Ama"])
    #expect(model.sharedBills.map(\.name) == ["Water"])
    #expect(PeopleModel.sharedBillLine(model.sharedBills[0]) == "Split 2 ways when the description contains SAMPLE WATER BOARD. Used 2 times.")
    let created = try await model.add(AddPersonForm(name: "Sunil").validate().get())
    #expect(created.kind == .person)
    #expect(model.sections.allSquare.contains { $0.name == "Sunil" })
    #expect(try await api.people().contains { $0.name == "Sunil" })
  }

  @Test("a person: standings, places in the currency, recent history, settling and Undo")
  func personModel() async throws {
    let api = MockNettAPI()
    let model = PersonModel(personId: SampleData.Ids.ama, api: api, today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.loadError == nil)
    #expect(model.standings.map(\.sentence) == ["Ama owes you Rs 2,000.00"])
    #expect(model.places.allSatisfy { !$0.archived })
    #expect(model.places(in: "LKR").contains { $0.id == SampleData.Ids.cash })
    #expect(model.defaultPlace(in: "LKR") == SampleData.Ids.cash)
    #expect(model.defaultPlace(in: "EUR") == nil)
    let form = try #require(model.settleForm())
    #expect(form.accountId == SampleData.Ids.cash && form.date == PlacesFormat.sampleToday)
    let detail = try await model.settle(form.validate().get())
    #expect(detail.kind == .settlement)
    #expect(model.standings.map(\.text) == ["All square"])
    #expect(model.recent.contains { $0.id == detail.id })
    try await model.undoSettlement(transactionId: detail.id)
    #expect(try await api.transaction(id: detail.id).state == .void)
  }

  @Test("an unknown person reports not found")
  func missingPerson() async {
    let model = PersonModel(personId: "nobody", api: MockNettAPI())
    await model.load()
    #expect(model.loadError?.mockCaseName == "notFound")
    #expect(model.settleForm() == nil && model.standings.isEmpty)
  }

  @Test("settle places: own money places by name, nothing archived")
  func settlePlaces() {
    let places = PersonModel.settlePlaces(SampleData.accountsView.accounts)
    #expect(!places.contains { $0.id == SampleData.Ids.oldSavings })
    #expect(places.map(\.name) == places.map(\.name).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending })
  }
}
