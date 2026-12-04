import Foundation

/// The words of Change category, which saves a rule (owner, 4 Dec): what the sheet says before
/// the tap, and the snackbar after it, in the Questions screen's wording (`QuestionText`).
public enum RefileText {
  /// Under the pick, before "File as Groceries": the rule, and what else it files.
  public static func consequence(_ preview: RefilePreview) -> String {
    guard let rule = preview.rule else {
      return "Files only this payment: nett has nothing in it to match, so no rule is saved."
    }
    let also: String
    switch preview.alsoFiledTransactionIds.count {
    case 0: also = "It files new payments like this from now on; ones already filed stay as they are."
    case 1: also = "It also files the payment waiting in Questions; ones already filed stay as they are."
    case let count: also = "It also files the \(count) payments waiting in Questions; ones already filed stay as they are."
    }
    return "Saves a rule: \(rule.summary). \(also)"
  }

  /// The snackbar: "Filed as Groceries · Saved as a rule", "… · It also filed 3 more", or just
  /// "Filed as Groceries" when no rule could be saved.
  public static func filed(as category: String, rule: RuleRef?, alsoFiled: Int) -> String {
    guard rule != nil else { return "Filed as \(category)" }
    let base = "Filed as \(category) · Saved as a rule"
    return alsoFiled == 0 ? base : "\(base) · It also filed \(alsoFiled) more"
  }
}
