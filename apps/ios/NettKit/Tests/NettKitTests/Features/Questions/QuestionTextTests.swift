import Foundation
import Testing
@testable import NettKit

@Suite("Questions: wording")
struct QuestionTextTests {
  private let today = Today.day("2026-12-04")

  private func group(count: Int = 12, total: Int64 = 1_420_050, first: String = "2026-09-03", last: String = "2026-11-28")
    -> QuestionGroup
  {
    QuestionGroup(
      key: "m:out:sample cafe", label: "SAMPLE CAFE", kind: .categorize, count: count, total: Today.lkr(total),
      firstDate: first, lastDate: last, options: [], bestOptionId: "a",
      representativeQuestionId: "e1000000-0000-4000-8000-000000000001", sample: [])
  }

  private func groupResult(resolved: Int) -> AnswerGroupResult {
    AnswerGroupResult(
      groupKey: "m:out:sample cafe",
      rule: RuleRef(id: "f1000000-0000-4000-8000-000000000009", summary: #"Merchant equals "SAMPLE CAFE" -> Groceries"#),
      resolvedQuestionIds: (0..<resolved).map { "q\($0)" }, transactionIds: [])
  }

  @Test("month spans show a year only when it is not this one", arguments: [
    ("2026-11-02", "2026-11-28", "Nov"), ("2026-08-01", "2026-11-30", "Aug–Nov"),
    ("2025-08-01", "2025-11-30", "Aug–Nov 2025"), ("2025-12-01", "2026-02-01", "Dec 2025–Feb 2026"),
    ("bad", "2026-11-01", ""),
  ])
  func monthSpan(first: String, last: String, expected: String) {
    #expect(QuestionText.monthSpan(first: first, last: last, today: today) == expected)
  }

  @Test("group facts: how often, how much in whole units, which months")
  func facts() {
    #expect(QuestionText.groupFacts(group(), today: today) == "12 times · Rs 14,201 · Sep–Nov")
    #expect(QuestionText.groupFacts(group(total: -1_420_050), today: today) == "12 times · Rs 14,201 · Sep–Nov")
    #expect(QuestionText.groupFacts(group(first: "x", last: "y"), today: today) == "12 times · Rs 14,201")
  }

  @Test("a group's button names the outcome")
  func fileGroup() {
    #expect(QuestionText.fileGroup(12, as: "Groceries") == "File 12 as Groceries")
  }

  @Test("progress reads Teach Nett, merchant singular and plural")
  func progress() {
    #expect(QuestionText.progress(ReviewProgress(taught: 3, total: 9)) == "Teach Nett: 3 of 9 merchants")
    #expect(QuestionText.progress(ReviewProgress(taught: 0, total: 1)) == "Teach Nett: 0 of 1 merchant")
  }

  @Test("the group snackbar's count is the card's; anything else the rule filed is said apart")
  func groupFeedback() {
    #expect(QuestionText.groupFeedback(groupResult(resolved: 12), cardCount: 12, label: "Groceries")
      == "Filed 12 as Groceries · Saved as a rule")
    #expect(QuestionText.groupFeedback(groupResult(resolved: 15), cardCount: 12, label: "Groceries")
      == "Filed 12 as Groceries · Saved as a rule · It also filed 3 more the rule matched")
    // Some were answered elsewhere first: never "Filed 3" under a "2 times" card, never more than resolved.
    #expect(QuestionText.groupFeedback(groupResult(resolved: 1), cardCount: 2, label: "Rent")
      == "Filed 1 as Rent · Saved as a rule")
  }

  @Test("single answers say whether a rule was saved and what else they answered")
  func singleFeedback() {
    let rule = RuleRef(id: "f1", summary: "s")
    #expect(QuestionText.singleFeedback(
      AnswerQuestionResult(questionId: "q", transactionId: "t", rule: rule, autoResolvedQuestionIds: []), label: "Groceries")
      == "Filed as Groceries · Saved as a rule")
    #expect(QuestionText.singleFeedback(
      AnswerQuestionResult(questionId: "q", transactionId: "t", rule: nil, autoResolvedQuestionIds: ["a"]), label: "Skip this cycle")
      == "Answered: Skip this cycle · Also answered 1 similar question")
    #expect(QuestionText.singleFeedback(
      AnswerQuestionResult(questionId: "q", transactionId: nil, rule: rule, autoResolvedQuestionIds: ["a", "b"]), label: "Rent")
      == "Filed as Rent · Saved as a rule · Also answered 2 similar questions")
  }

  @Test("undo says how many payments went back to Questions")
  func undone() {
    #expect(QuestionText.undone(UndoRuleResult(ruleId: "r", revertedTransactionIds: [])) == "Rule removed")
    #expect(QuestionText.undone(UndoRuleResult(ruleId: "r", revertedTransactionIds: ["a"]))
      == "Rule removed. 1 transaction is back in Questions.")
    #expect(QuestionText.undone(UndoRuleResult(ruleId: "r", revertedTransactionIds: ["a", "b"]))
      == "Rule removed. 2 transactions are back in Questions.")
  }

  @Test("flags for questions that should not wait")
  func flags() {
    func card(_ kind: QuestionKind, urgent: Bool = false) -> QuestionCard {
      QuestionCard(
        id: "q", kind: kind, prompt: "p", options: [], bestOptionId: "a", amount: nil, urgent: urgent, transaction: nil,
        createdAt: .distantPast)
    }
    #expect(QuestionText.flag(card(.neverPosted)) == "Does not add up")
    #expect(QuestionText.flag(card(.amountMismatch)) == "Does not add up")
    #expect(QuestionText.flag(card(.cancelAmbiguous, urgent: true)) == "Does not add up")
    #expect(QuestionText.flag(card(.routeAccount)) == "Unknown account")
    #expect(QuestionText.flag(card(.categorize, urgent: true)) == "Large amount")
    #expect(QuestionText.flag(card(.categorize)) == nil)
    #expect(QuestionText.flag(card(.unknown("new_kind"))) == nil)
  }

  @Test("Home's title counts a group once; cash counts name the outcome; problems get plain titles")
  func misc() {
    #expect(QuestionText.homeTitle(count: 0) == "Questions")
    #expect(QuestionText.homeTitle(count: 1) == "1 question")
    #expect(QuestionText.homeTitle(count: 7) == "7 questions")
    #expect(QuestionText.recordCount(Today.lkr(450_000)) == "Record Rs 4,500.00 counted")
    #expect(QuestionText.problemTitle(.conflict("x")) == "That changed in the meantime")
    #expect(QuestionText.problemTitle(.offline) == "You're offline")
    #expect(QuestionText.problemTitle(.server("x")) == "That didn't save")
  }
}

@Suite("Questions: choices and what they send")
struct QuestionChoicesTests {
  private let today = Today.day("2026-12-04")
  private let groceries = QuestionOption(
    id: "a", label: "Groceries", action: .classify(.categorize(categoryId: "b1-groceries")), rulable: true)
  private let ama = QuestionOption(id: "b", label: "Ama owes me", action: .classify(.person(personId: "c1-ama")), rulable: true)
  private let keep = QuestionOption(id: "c", label: "It's still pending", action: .keep, rulable: false)
  private let notRulable = QuestionOption(
    id: "d", label: "Just this once", action: .classify(.categorize(categoryId: "b1-x")), rulable: false)
  private let other = QuestionOption(id: "other", label: "Something else", action: .somethingElse, rulable: false)

  private func group(_ options: [QuestionOption], best: String = "a", sample: [TransactionListItem] = []) -> QuestionGroup {
    QuestionGroup(
      key: "m:out:sample cafe", label: "SAMPLE CAFE", kind: .categorize, count: 3, total: Today.lkr(900),
      firstDate: "2026-11-01", lastDate: "2026-11-20", options: options, bestOptionId: best,
      representativeQuestionId: "e1000000-0000-4000-8000-000000000001", sample: sample)
  }

  private func card(_ options: [QuestionOption], best: String = "a", amount: Int64 = -900) -> QuestionCard {
    QuestionCard(
      id: "e1000000-0000-4000-8000-000000000002", kind: .categorize, prompt: "Rs 9.00 for SAMPLE CAFE. What was it?",
      options: options, bestOptionId: best, amount: Today.lkr(abs(amount)),
      transaction: TransactionListItem(
        id: "d1", kind: .purchase, state: .estimated, source: .sms, purchaseDate: "2026-11-20", description: "SAMPLE CAFE 01",
        merchant: amount < 0 ? "SAMPLE CAFE" : nil, account: nil, amount: Today.lkr(amount), counterpartLabel: "Uncategorised",
        confidence: 40, hasOpenQuestion: true),
      createdAt: .distantPast)
  }

  @Test("a group offers only answers a rule can follow, best guess first, Something else apart")
  func groupChoices() {
    let (choices, rest) = QuestionChoices.groupChoices(group([keep, ama, notRulable, groceries, other]))
    #expect(choices.map(\.id) == ["a", "b"])
    #expect(rest == other)
    let noOther = QuestionChoices.groupChoices(group([ama, groceries], best: "b"))
    #expect(noOther.choices.map(\.id) == ["b", "a"] && noOther.other == nil)
  }

  @Test("a group answer sends the option's action as custom, never its id, and no questionId")
  func groupAnswer() throws {
    let g = group([groceries, keep])
    let input = try #require(QuestionChoices.groupAnswer(g, option: groceries))
    #expect(input == AnswerGroupInput(groupKey: g.key, answer: .custom(.classify(.categorize(categoryId: "b1-groceries")))))
    #expect(input.questionId == nil)
    let json = String(data: try JSONEncoder.nett.encode(input), encoding: .utf8) ?? ""
    #expect(!json.contains("optionId") && json.contains(#""custom""#))
    #expect(QuestionChoices.groupAnswer(g, option: keep) == nil)
    #expect(QuestionChoices.groupAnswer(g, option: notRulable) == nil)
  }

  @Test("a single answer saves a rule only where the option allows one; a count carries the amount")
  func singleAnswer() {
    #expect(QuestionChoices.singleAnswer(groceries) == .option(id: "a", saveAsRule: true, cashCountedMinor: nil))
    #expect(QuestionChoices.singleAnswer(keep) == .option(id: "c", saveAsRule: nil, cashCountedMinor: nil))
    let count = QuestionOption(id: "a", label: "Count my cash", action: .cashCount, rulable: false)
    #expect(QuestionChoices.singleAnswer(count, countedMinor: 450_000) == .option(id: "a", saveAsRule: nil, cashCountedMinor: 450_000))
  }

  @Test("swiping answers the best guess only when one tap can: never a void or a count")
  func swipe() {
    #expect(QuestionChoices.swipeAnswer(card([ama, groceries, other])) == groceries)
    let void = QuestionOption(id: "a", label: "It never went through", action: .void(reason: "Never posted"), rulable: false)
    #expect(QuestionChoices.swipeAnswer(card([void, keep])) == nil)
    let count = QuestionOption(id: "a", label: "Count my cash", action: .cashCount, rulable: false)
    #expect(QuestionChoices.swipeAnswer(card([count])) == nil)
    #expect(QuestionChoices.swipeAnswer(card([other], best: "other")) == nil)
  }

  @Test("a full swipe answers only when the answer has an Undo (a rule); otherwise the button must be tapped")
  func fullSwipe() {
    #expect(QuestionChoices.allowsFullSwipe(card([groceries, ama, other])))
    let savings = QuestionOption(
      id: "a", label: "Move Rs 50,000.00 to savings", action: .confirmSavings(amountMinor: 5_000_000), rulable: false)
    #expect(QuestionChoices.swipeAnswer(card([savings])) == savings, "still offered as a swipe button")
    #expect(!QuestionChoices.allowsFullSwipe(card([savings])))
    let fee = QuestionOption(id: "a", label: "Yes, Rs 25.00 was a fee", action: .feeSplit(feeMinor: 2_500), rulable: false)
    #expect(!QuestionChoices.allowsFullSwipe(card([fee])))
    #expect(!QuestionChoices.allowsFullSwipe(card([keep])))
    let count = QuestionOption(id: "a", label: "Count my cash", action: .cashCount, rulable: false)
    #expect(!QuestionChoices.allowsFullSwipe(card([count])))
  }

  @Test("voids need a confirmation; counts need the amount")
  func kinds() {
    #expect(QuestionChoices.isDestructive(.void(reason: "x")))
    #expect(QuestionChoices.isDestructive(.voidTransaction(transactionId: "d1")))
    #expect(!QuestionChoices.isDestructive(.keep))
    #expect(QuestionChoices.needsCount(.cashCount) && !QuestionChoices.needsCount(.keep))
    #expect(QuestionChoices.countCurrency(card([groceries])) == "LKR")
  }

  @Test("Something else for one question: income for money in, category for money out, void last; the merchant names the rule")
  func questionTarget() {
    let out = PickerTarget.question(card([groceries, other]))
    #expect(out.tabs == [.category, .person, .transfer, .void] && !out.alwaysRule)
    #expect(out.ruleSubject == "SAMPLE CAFE" && out.alwaysRuleNote == nil)
    let moneyIn = PickerTarget.question(card([groceries], amount: 5_000))
    #expect(moneyIn.tabs.first == .income)
    #expect(moneyIn.ruleSubject == "SAMPLE CAFE 01")  // no merchant: the description
  }

  @Test("Something else for a group: no void, always a rule, money in from the sample or an income option")
  func groupTarget() {
    let target = PickerTarget.group(group([groceries, other]))
    #expect(target.tabs == [.category, .person, .transfer] && target.alwaysRule)
    #expect(target.prompt == "SAMPLE CAFE, 3 times. What is it?")
    #expect(target.alwaysRuleNote?.hasPrefix("Saved as a rule for SAMPLE CAFE,") == true)
    let salary = QuestionOption(id: "a", label: "Salary", action: .classify(.income(incomeAccountId: "b1-salary")), rulable: true)
    #expect(PickerTarget.group(group([salary])).tabs.first == .income)
  }

  @Test("picker lists: sorted by name, own money places only, nothing that answers nothing")
  func pickerData() {
    let view = AccountsView(
      accounts: [
        Today.bank(id: "a1", name: "zeta bank"), Today.bank(id: "a2", name: "Alpha bank"),
        AccountSummary(
          id: "a3", kind: .bank, name: "Old", currency: "LKR", isSpendable: false, archived: true, balances: []),
        AccountSummary(
          id: "a4", kind: .expense, name: "Unidentified", currency: nil, systemRole: .unidentified, isSpendable: false,
          balances: []),
        AccountSummary(
          id: "a5", kind: .cash, name: "Cash", currency: "LKR", systemRole: .cashWallet, isSpendable: true, balances: []),
      ],
      categories: [NamedPlace(id: "c2", name: "Rent"), NamedPlace(id: "c1", name: "Éating out")],
      incomeSources: [NamedPlace(id: "i1", name: "Salary")], people: [NamedPlace(id: "p1", name: "Ama")])
    let data = PickerData(view)
    #expect(data.accounts.map(\.id) == ["a2", "a5", "a1"])
    #expect(data.categories.map(\.name) == ["Éating out", "Rent"])
    #expect(data.places(for: .income).map(\.id) == ["i1"])
    #expect(data.places(for: .person).map(\.id) == ["p1"])
    #expect(data.places(for: .void).isEmpty)
    #expect(data.places(for: .category, matching: "eat").map(\.id) == ["c1"])
    #expect(data.places(for: .category, matching: "  ").count == 2)
    #expect(data.places(for: .transfer, matching: "BANK").count == 2)
  }

  @Test("each list files under its own kind of answer")
  func tabs() {
    #expect(PickerTab.category.classification("x") == .categorize(categoryId: "x"))
    #expect(PickerTab.income.classification("x") == .income(incomeAccountId: "x"))
    #expect(PickerTab.person.classification("x") == .person(personId: "x"))
    #expect(PickerTab.transfer.classification("x") == .transfer(toAccountId: "x"))
    #expect(PickerTab.void.classification("x") == nil)
    #expect(PickerTab.void.title == "Didn’t happen")
    #expect(VoidReason.allCases.map(\.reason) == ["duplicate", "never_happened"])
  }

  @Test(
    "an empty list says nothing matches only when something was typed; else that there is none yet",
    arguments: [
      (PickerTab.person, "", "No people yet."),
      (PickerTab.person, "   ", "No people yet."),
      (PickerTab.person, "Zed", "No one by that name."),
      (PickerTab.category, "", "No categories yet."),
      (PickerTab.category, "zzz", "No category by that name."),
      (PickerTab.income, "", "No income sources yet."),
      (PickerTab.income, "x", "No income source by that name."),
      (PickerTab.transfer, "", "No other accounts yet."),
      (PickerTab.transfer, "x", "No account by that name."),
    ])
  func emptyLists(_ tab: PickerTab, query: String, expected: String) {
    #expect(tab.emptyText(searching: query) == expected)
  }

  @Test("every list but Didn't happen has a search field")
  func searchable() {
    #expect(PickerTab.allCases.filter(\.isSearchable) == [.category, .income, .person, .transfer])
  }

  @Test("the sheet knows its one question; a group has none")
  func targetQuestion() {
    let question = card([groceries, other])
    #expect(PickerTarget.question(question).singleQuestion == question)
    #expect(PickerTarget.remembered(question).singleQuestion == question)
    #expect(PickerTarget.group(group([groceries])).singleQuestion == nil)
  }

  @Test("one void confirmation: it names the question's own payment, then what voiding does")
  func voidConfirmation() {
    #expect(VoidReason.confirmTitle == "Void this payment?")
    #expect(VoidReason.confirmButton == "Void this payment")
    #expect(VoidReason.keepButton == "Keep it")
    #expect(
      VoidReason.confirmMessage(card([groceries]), today: today)
        == "SAMPLE CAFE, Rs 9.00 on 20 Nov. \(VoidReason.consequence)")
    // Money in has no merchant: the description names it, the amount without a sign.
    #expect(
      VoidReason.confirmMessage(card([groceries], amount: 5_000), today: today)
        == "SAMPLE CAFE 01, Rs 50.00 on 20 Nov. \(VoidReason.consequence)")
    let noPayment = QuestionCard(
      id: "q", kind: .neverPosted, prompt: "p", options: [], bestOptionId: "a", amount: nil, transaction: nil,
      createdAt: .distantPast)
    #expect(VoidReason.confirmMessage(noPayment, today: today) == VoidReason.consequence)
  }
}
