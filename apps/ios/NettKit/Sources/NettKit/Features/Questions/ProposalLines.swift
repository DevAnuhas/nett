import Foundation

/// One line of a proposal's preview, in words: what Confirm writes (docs/ai.md §5.5). Draft words
/// for the owner (docs/ios/DECISIONS-FOR-OWNER.md, "Proposed in the build").
public struct ProposalLine: Hashable, Sendable, Identifiable {
  public var id: Int
  public var title: String
  /// The payment's description and date, or what the line settles; nil when the title says it all.
  public var detail: String?
  /// The amount, unsigned (the title says which way); nil when the line moves no money. Shown with
  /// `MoneyText`, so VoiceOver speaks it as money.
  public var amount: Money?

  public init(id: Int, title: String, detail: String?, amount: Money?) {
    self.id = id
    self.title = title
    self.detail = detail
    self.amount = amount
  }
}

public enum ProposalLines {
  /// A line this build cannot show (a kind or a value the server added later): the preview cannot
  /// be confirmed, and this says why.
  public static let unknownLine = "Something this version of Nett can’t show. Update Nett to confirm it."

  /// The preview in words, in the order the server sent it. A payment becomes its own share line
  /// and one line per person. Dates read as the app's short dates ("28 Nov").
  public static func lines(_ preview: [ProposalDraft], today: LocalDate) -> [ProposalLine] {
    var lines: [ProposalLine] = []
    func add(_ title: String, _ detail: String? = nil, _ amount: Money? = nil) {
      lines.append(ProposalLine(id: lines.count, title: title, detail: detail, amount: amount?.magnitude))
    }
    func detail(_ description: String, _ date: String) -> String {
      "\(description) · \(DayText.shortDate(date, today: today))"
    }
    for draft in preview {
      switch draft {
      case .newPerson(_, let name):
        add("New person: \(name)")
      case .payment(let payment):
        let about = detail(payment.description, payment.date)
        if let mine = payment.myShare { add("Your share, filed under \(mine.categoryName)", about, mine.amount) }
        for share in payment.shares { add(shareTitle(share), about, share.amount) }
      case .repayment(let repayment):
        add("\(repayment.person.name) paid you back", detail(repayment.description, repayment.date), repayment.amount)
      case .cash(let cash):
        add(cashTitle(cash), detail(cash.accountName, cash.date), cash.amount)
      case .personBalance(let person, let change):
        add(balanceTitle(person.name, change), nil, change.isZero ? nil : change)
      case .unknown:
        add(unknownLine)
      }
    }
    return lines
  }

  private static func shareTitle(_ share: PaymentShare) -> String {
    switch share.relation {
    case .owes: "\(share.person.name) owes you their share"
    case .gift: "A gift to \(share.person.name), filed with your share"
    case .alreadyPaid: "\(share.person.name)’s share, already paid back"
    case .unknown: "\(share.person.name)’s share"
    }
  }

  /// Which way cash moved; a way this build doesn't know names no direction.
  private static func cashTitle(_ cash: CashDraft) -> String {
    switch cash.direction {
    case .theyPaidMe: "Cash from \(cash.person.name)"
    case .iPaidThem: "Cash to \(cash.person.name)"
    case .unknown: "Cash between you and \(cash.person.name)"
    }
  }

  /// What the proposal does to one person's balance: a change, said as one, so it reads true
  /// whatever they owed before (+ they owe the owner more, - less).
  private static func balanceTitle(_ name: String, _ change: Money) -> String {
    if change.isZero { return "\(name): settled, no change to what they owe" }
    return change.isPositive ? "\(name) owes you this much more" : "\(name) owes you this much less"
  }
}
