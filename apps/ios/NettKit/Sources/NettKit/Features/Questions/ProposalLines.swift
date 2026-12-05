import Foundation

/// One line of a proposal's preview, in words: what Confirm writes (docs/ai.md §5.5). Draft words
/// for the owner (docs/ios/DECISIONS-FOR-OWNER.md, "Proposed in the build").
public struct ProposalLine: Hashable, Sendable, Identifiable {
  public var id: Int
  public var title: String
  /// The payment's description and date, or what the line settles; nil when the title says it all.
  public var detail: String?
  /// The amount, formatted; nil when the line moves no money (a new person).
  public var amount: String?

  public init(id: Int, title: String, detail: String?, amount: String?) {
    self.id = id
    self.title = title
    self.detail = detail
    self.amount = amount
  }
}

public enum ProposalLines {
  /// A line this build cannot show (a kind the server added later): the preview cannot be
  /// confirmed, and this says why.
  public static let unknownLine = "Something this version of Nett can’t show. Update Nett to confirm it."

  /// The preview in words, in the order the server sent it. A payment becomes its own share line
  /// and one line per person.
  public static func lines(_ preview: [ProposalDraft]) -> [ProposalLine] {
    var lines: [ProposalLine] = []
    func add(_ title: String, _ detail: String? = nil, _ amount: Money? = nil) {
      lines.append(ProposalLine(id: lines.count, title: title, detail: detail, amount: amount.map { MoneyFormatter.format($0, sign: .never) }))
    }
    for draft in preview {
      switch draft {
      case .newPerson(_, let name):
        add("New person: \(name)")
      case .payment(let payment):
        let detail = "\(payment.description) · \(payment.date)"
        if let mine = payment.myShare { add("Your share, filed under \(mine.categoryName)", detail, mine.amount) }
        for share in payment.shares { add(shareTitle(share), detail, share.amount) }
      case .repayment(let repayment):
        add("\(repayment.person.name) paid you back", "\(repayment.description) · \(repayment.date)", repayment.amount)
      case .cash(let cash):
        let title = cash.direction == .iPaidThem ? "Cash to \(cash.person.name)" : "Cash from \(cash.person.name)"
        add(title, "\(cash.accountName) · \(cash.date)", cash.amount)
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

  /// What the proposal does to one person's balance: a change, said as one.
  private static func balanceTitle(_ name: String, _ change: Money) -> String {
    if change.isZero { return "\(name): settled, no change to what they owe" }
    return change.isPositive ? "\(name) owes you this much more" : "You owe \(name) this much more"
  }
}
