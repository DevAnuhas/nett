import Foundation
import Testing
@testable import NettKit

@Suite("Timeline: Change category's words")
struct RefileTextTests {
  private let rule = RefilePreview.Rule(summary: #"Merchant is "SAMPLE CAFE" -> Groceries"#)

  @Test("the sheet says the rule and what else it files, in plain words")
  func consequence() {
    #expect(
      RefileText.consequence(RefilePreview(rule: rule, alsoFiledTransactionIds: []))
        == #"Saves a rule: Merchant is "SAMPLE CAFE" -> Groceries. It files new payments like this from now on; ones already filed stay as they are."#)
    #expect(
      RefileText.consequence(RefilePreview(rule: rule, alsoFiledTransactionIds: ["a"]))
        == #"Saves a rule: Merchant is "SAMPLE CAFE" -> Groceries. It also files the payment waiting in Questions; ones already filed stay as they are."#)
    #expect(
      RefileText.consequence(RefilePreview(rule: rule, alsoFiledTransactionIds: ["a", "b", "c"]))
        == #"Saves a rule: Merchant is "SAMPLE CAFE" -> Groceries. It also files the 3 payments waiting in Questions; ones already filed stay as they are."#)
    #expect(
      RefileText.consequence(RefilePreview(rule: nil, alsoFiledTransactionIds: []))
        == "Files only this payment: Nett has nothing in it to match, so no rule is saved.")
  }

  @Test("the snackbar reads like the Questions screen's")
  func snackbar() {
    let saved = RefileResult.Rule(id: "r", summary: rule.summary, created: true)
    let reused = RefileResult.Rule(id: "r", summary: rule.summary, created: false)
    #expect(RefileText.filed(as: "Groceries", rule: saved, alsoFiled: 0) == "Filed as Groceries · Saved as a rule")
    #expect(RefileText.filed(as: "Groceries", rule: saved, alsoFiled: 3) == "Filed as Groceries · Saved as a rule · It also filed 3 more")
    #expect(RefileText.filed(as: "Groceries", rule: reused, alsoFiled: 0) == "Filed as Groceries · Uses a rule you already have")
    #expect(RefileText.filed(as: "Groceries", rule: nil, alsoFiled: 0) == "Filed as Groceries")
    #expect(RefileText.filedBack(under: "Eating out") == "Filed back under Eating out · the rule stays")
  }
}
