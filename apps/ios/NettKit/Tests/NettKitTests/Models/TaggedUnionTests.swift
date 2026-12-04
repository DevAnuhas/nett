import Foundation
import Testing
@testable import NettKit

@Suite("Tagged unions decode every variant and keep unknown ones")
struct TaggedUnionTests {
  @Test("OptionAction: every type in the contract, then an unknown one")
  func optionActions() throws {
    let actions = try ModelFixture.decode([OptionAction].self, "option-actions")
    let expected: [OptionAction] = [
      .classify(.categorize(categoryId: "b1000000-0000-4000-8000-000000000001")),
      .classify(.person(personId: "p1000000-0000-4000-8000-000000000001")),
      .classify(.split(Split(
        categoryId: "b1000000-0000-4000-8000-000000000003",
        shares: [PersonShare(personId: "p1000000-0000-4000-8000-000000000001", weight: 1)], myWeight: 1))),
      .classify(.transfer(toAccountId: "a1000000-0000-4000-8000-000000000002")),
      .classify(.income(incomeAccountId: "b1000000-0000-4000-8000-000000000010")),
      .assetSale,
      .void(reason: "Test charge"),
      .keep,
      .voidTransaction(transactionId: "t1000000-0000-4000-8000-000000000010"),
      .routeAccount(accountId: "a1000000-0000-4000-8000-000000000001"),
      .newAccount(kind: .creditCard, bankCode: "combank"),
      .feeSplit(feeMinor: 3_000),
      .noFee,
      .acceptStatementAmount,
      .confirmSavings(amountMinor: 5_000_000),
      .skipSavings,
      .cashCount,
      .somethingElse,
    ]
    #expect(Array(actions.prefix(expected.count)) == expected)
    guard case .unknown(let object) = actions.last else { Issue.record("not unknown"); return }
    #expect(object["type"] == .string("ask_later") && object["remindInDays"] == .integer(3))
  }

  @Test("every option action encodes back to the fixture's JSON, unknown payload included")
  func optionActionsEncodeLosslessly() throws {
    let data = try ModelFixture.data("option-actions")
    let actions = try JSONDecoder.nett.decode([OptionAction].self, from: data)
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(actions), try JSONSerialization.jsonObject(with: data)))
    #expect(try ModelFixture.roundTrip(actions) == actions)
  }

  @Test("RuleAction: the five classifications, tag, and an unknown type, all lossless")
  func ruleActions() throws {
    let data = try ModelFixture.data("rule-actions")
    let actions = try JSONDecoder.nett.decode([RuleAction].self, from: data)
    #expect(actions[1] == .classify(.person(personId: "p1000000-0000-4000-8000-000000000002")))
    guard case .classify(.split(let split)) = actions[2] else { Issue.record("not a split"); return }
    #expect(split.myWeight == 0 && split.shares.map(\.weight) == [1, 2])
    #expect(actions[5] == .tag(projectId: "j1000000-0000-4000-8000-000000000001"))
    guard case .unknown(let object) = actions[6] else { Issue.record("not unknown"); return }
    #expect(object["unitMinor"] == .integer(10_000))
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(actions), try JSONSerialization.jsonObject(with: data)))
  }

  @Test("a split action is flat: type, categoryId, shares and myWeight side by side")
  func splitIsFlat() throws {
    let action = RuleAction.classify(.split(Split(categoryId: "c", shares: [PersonShare(personId: "p", weight: 2)], myWeight: 1)))
    let object = try ModelFixture.encodedObject(action)
    #expect(object.keys.sorted() == ["categoryId", "myWeight", "shares", "type"])
    #expect(object["type"] as? String == "split")
  }

  @Test("an action without its tag is a decoding error, not an unknown")
  func missingTag() {
    #expect(throws: DecodingError.self) {
      try JSONDecoder.nett.decode(RuleAction.self, from: Data(#"{"categoryId":"c"}"#.utf8))
    }
    #expect(throws: DecodingError.self) {
      try JSONDecoder.nett.decode(OptionAction.self, from: Data(#"{"type":"categorize"}"#.utf8))
    }
  }

  @Test("QuestionAnswer with an option sends optionId and only the extras that are set")
  func optionAnswer() throws {
    #expect(try ModelFixture.encodedObject(QuestionAnswer.option(id: "a")) as NSDictionary == ["optionId": "a"])
    let full = try ModelFixture.encodedObject(QuestionAnswer.option(id: "a", saveAsRule: true, cashCountedMinor: 450_000))
    #expect(full as NSDictionary == ["optionId": "a", "saveAsRule": true, "cashCountedMinor": 450_000])
  }

  @Test("QuestionAnswer with a custom answer nests it under `custom`")
  func customAnswer() throws {
    let answer = QuestionAnswer.custom(.classify(.transfer(toAccountId: "a2")), saveAsRule: false)
    let object = try ModelFixture.encodedObject(answer)
    #expect(object["saveAsRule"] as? Bool == false)
    #expect(object["custom"] as? NSDictionary == ["type": "transfer", "toAccountId": "a2"])
    #expect(try ModelFixture.roundTrip(answer) == answer)
    for custom in [CustomAnswer.assetSale, .void(reason: "Duplicate"), .classify(.person(personId: "p1"))] {
      #expect(try ModelFixture.roundTrip(QuestionAnswer.custom(custom)) == .custom(custom))
    }
  }

  @Test("QuestionAnswer needs exactly one of optionId and custom")
  func answerXor() {
    for json in [#"{}"#, #"{"optionId":"a","custom":{"type":"asset_sale"}}"#, #"{"saveAsRule":true}"#] {
      #expect(throws: DecodingError.self) { try JSONDecoder.nett.decode(QuestionAnswer.self, from: Data(json.utf8)) }
    }
  }

  @Test("a custom answer of an unknown type round-trips unchanged")
  func unknownCustom() throws {
    let json = #"{"custom":{"type":"gift","from":"p1"}}"#
    let answer = try JSONDecoder.nett.decode(QuestionAnswer.self, from: Data(json.utf8))
    #expect(answer == .custom(.unknown(["type": .string("gift"), "from": .string("p1")])))
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(answer), try ModelFixture.json(json)))
  }

  @Test("AnswerGroupInput nests the answer and names the representative question")
  func groupInput() throws {
    let input = AnswerGroupInput(groupKey: "merchant:SAMPLE CAFE", answer: .option(id: "a"), questionId: "q1")
    let object = try ModelFixture.encodedObject(input)
    #expect(object as NSDictionary == ["groupKey": "merchant:SAMPLE CAFE", "answer": ["optionId": "a"], "questionId": "q1"])
    #expect(try ModelFixture.roundTrip(input) == input)
  }

  @Test("HeldReason: every kind with its message, and an unknown kind's message")
  func heldReasons() throws {
    let data = try ModelFixture.data("held-reasons")
    let reasons = try JSONDecoder.nett.decode([HeldReason].self, from: data)
    #expect(reasons.count == 8)
    #expect(reasons.allSatisfy { $0.message?.isEmpty == false })
    guard case .openingMismatch(let opening) = reasons[1] else { Issue.record("not opening"); return }
    #expect(opening.ledgerVerifiedAsOf == "2026-10-31" && opening.difference.minor == -5_000)
    #expect(reasons[3] == .olderThanVerified(.init(message: "Already verified up to 30 Nov.", verifiedAsOf: "2026-11-30", lastRowDate: "2026-11-15")))
    #expect(reasons[4] == .unknownAccount(message: "No place has account 100000000001.", accountRef: "100000000001"))
    #expect(reasons[6] == .unsupported(message: "No bank plug-in can read this file."))
    guard case .unknown = reasons[7] else { Issue.record("not unknown"); return }
    #expect(reasons[7].message == "The file is locked with a password.")
    #expect(try ModelFixture.encodesBack(reasons, to: data))
  }

  @Test("HeldReason: a statement that ends before the first day nett counts")
  func heldBeforeTrackFrom() throws {
    let json = #"{"kind":"before_track_from","message":"This statement ends before 1 Nov.","trackFrom":"2026-11-01","lastRowDate":"2026-10-31"}"#
    let reason = try JSONDecoder.nett.decode(HeldReason.self, from: Data(json.utf8))
    #expect(reason == .beforeTrackFrom(.init(message: "This statement ends before 1 Nov.", trackFrom: "2026-11-01", lastRowDate: "2026-10-31")))
    #expect(reason.message == "This statement ends before 1 Nov.")
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(reason), try ModelFixture.json(json)))
  }

  @Test("SelfCheckFailure: closing and an unknown kind")
  func selfCheckFailures() throws {
    let closing = #"{"kind":"closing","expected":{"minor":1,"currency":"LKR"},"printed":{"minor":2,"currency":"LKR"},"difference":{"minor":1,"currency":"LKR"}}"#
    let failure = try JSONDecoder.nett.decode(SelfCheckFailure.self, from: Data(closing.utf8))
    guard case .closing(let payload) = failure else { Issue.record("not closing"); return }
    #expect(payload.difference.minor == 1)
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(failure), try ModelFixture.json(closing)))
    let unknown = try JSONDecoder.nett.decode(SelfCheckFailure.self, from: Data(#"{"kind":"encoding","row":3}"#.utf8))
    #expect(unknown == .unknown(["kind": .string("encoding"), "row": .integer(3)]))
  }

  @Test("SetPlanInput: every section, null versus absent, and an unknown section")
  func planInputs() throws {
    let data = try ModelFixture.data("plan-inputs")
    let inputs = try JSONDecoder.nett.decode([SetPlanInput].self, from: data)
    #expect(inputs.map(\.section) == [
      "savings", "reserved", "income", "cap", "cap", "shared_bill", "goal", "holding", "holding_price", "project",
      "savings_decision", "auto_sweep",
    ])
    guard case .income(let income) = inputs[2] else { Issue.record("not income"); return }
    #expect(income.payerPattern == .null && income.expectedMinor == .value(25_000_000) && income.accountId == nil)
    #expect(inputs[3] == .cap(categoryId: "b1000000-0000-4000-8000-000000000001", capMinor: 4_000_000))
    #expect(inputs[4] == .cap(categoryId: "b1000000-0000-4000-8000-000000000002", capMinor: nil))
    guard case .goal(let goal) = inputs[6] else { Issue.record("not goal"); return }
    #expect(goal.targetDate == .null && goal.depositBps == .value(2_000) && goal.fundingAccountIds == nil)
    guard case .project(let project) = inputs[9] else { Issue.record("not project"); return }
    #expect(project.budgetMinor == .null && project.status == .active)
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(inputs), try JSONSerialization.jsonObject(with: data)))
  }

  @Test("removing a cap sends capMinor: null, never leaves the key out")
  func capRemoval() throws {
    let object = try ModelFixture.encodedObject(SetPlanInput.cap(categoryId: "c1", capMinor: nil))
    #expect(object.keys.sorted() == ["capMinor", "categoryId", "section"])
    #expect(object["capMinor"] is NSNull)
  }

  @Test("an income section with nothing to clear sends only what is set")
  func incomeSection() throws {
    let object = try ModelFixture.encodedObject(SetPlanInput.income(.init(isSalary: false, expectedDay: .value(1))))
    #expect(object as NSDictionary == ["section": "income", "isSalary": false, "expectedDay": 1])
  }
}
