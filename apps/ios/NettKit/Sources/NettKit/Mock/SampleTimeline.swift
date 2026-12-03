import Foundation

// Three weeks of synthetic timeline (today back to 21 days ago) with the evidence each source
// leaves: bank texts in ComBank's and Sampath's formats (docs/bank-formats.md), statement rows for
// what a statement already confirmed, a receipt photo and manual notes. Some transactions carry
// open questions: two merchant groups and one single of each other kind.

extension SampleData {
  /// The places the timeline moves money on.
  enum Place: CaseIterable {
    case comBank, sampath, credit, cash, genie, unassigned

    var id: String {
      switch self {
      case .comBank: Ids.comBank
      case .sampath: Ids.sampath
      case .credit: Ids.comBankCredit
      case .cash: Ids.cash
      case .genie: Ids.genie
      case .unassigned: Ids.unassigned
      }
    }

    var name: String {
      switch self {
      case .comBank: "ComBank debit"
      case .sampath: "Sampath savings"
      case .credit: "ComBank credit"
      case .cash: "Cash"
      case .genie: "Genie"
      case .unassigned: unassignedName
      }
    }

    var kind: AccountKind {
      switch self {
      case .comBank, .sampath: .bank
      case .credit: .creditCard
      case .cash: .cash
      case .genie: .wallet
      case .unassigned: .clearing
      }
    }

    /// Statement checkpoint: transactions this many days ago or older are confirmed by a statement.
    var verifiedDaysAgo: Int? {
      switch self {
      case .comBank: 5
      case .credit: 13
      default: nil
      }
    }

    var importId: String? {
      switch self {
      case .comBank: Ids.novemberImport
      case .credit: creditImportId
      default: nil
      }
    }
  }

  static let creditImportId = uuid("11", 3)

  /// The non-money side of a transaction.
  enum Counterpart {
    case category(String)
    case income(String)
    /// Money to (out) or from (in) a person.
    case person(String)
    case place(Place)
    /// Split with a person: half to the category, half owed by the person.
    case split(category: String, person: String)
  }

  /// An open question raised with the transaction.
  enum QuestionSeed {
    /// What was it? `group` puts questions on the same merchant into one group.
    case categorize(group: String?, best: String, alternate: String)
    case transferOrSpend
    case feePattern(feeMinor: Int64)
    case neverPosted
    case routeAccount
  }

  struct TimelineRow {
    var daysAgo: Int
    var hour: Int
    var minute: Int
    var place: Place
    /// The descriptor as the bank prints it (or the owner's description for manual entries).
    var description: String
    var merchant: String?
    /// Signed on the place: − out, + in.
    var minor: Int64
    var kind: TxnKind = .purchase
    var counterpart: Counterpart
    var original: Money?
    var question: QuestionSeed?
    var projectId: String?
    var note: String?
    var receipt = false
    /// Bank text this transaction came from; nil = from the statement (or manual).
    var sms: SMSStyle? = .purchase
    var declinedFirstOnComBank = false
    var neverPosted = false
  }

  enum SMSStyle {
    case purchase, credit, atm
  }

  /// One row per transaction, grouped by place.
  static let timelineRows: [TimelineRow] = {
    let cafe = "SAMPLE CAFE COLOMBO 05 LK"
    let foodApp = "SAMPLE FOOD APP 40000001"
    let supermarket = "SAMPLE SUPERMARKET NUGEGODA COLK"
    let fuel = "SAMPLE FUEL STATION COLOMBO 04 LK"
    let cafeQuestion = QuestionSeed.categorize(group: "SAMPLE CAFE", best: Ids.eatingOut, alternate: Ids.groceries)
    let foodQuestion = QuestionSeed.categorize(group: "SAMPLE FOOD APP", best: Ids.eatingOut, alternate: Ids.groceries)
    let unsorted = Counterpart.category(Ids.uncategorised)
    var rows: [TimelineRow] = []
    // ComBank debit (#1234)
    for (days, hour, minute, minor) in [(1, 8, 40, -120_000), (2, 9, 5, -95_000), (4, 8, 55, -145_000), (6, 9, 10, -85_000), (8, 8, 50, -110_000)] as [(Int, Int, Int, Int64)] {
      rows.append(TimelineRow(daysAgo: days, hour: hour, minute: minute, place: .comBank, description: cafe, merchant: "SAMPLE CAFE", minor: minor, counterpart: unsorted, question: cafeQuestion))
    }
    for (days, minor) in [(9, -90_000), (11, -130_000), (13, -85_000), (14, -85_000), (15, -100_000), (17, -95_000)] as [(Int, Int64)] {
      rows.append(TimelineRow(daysAgo: days, hour: 9, minute: 0, place: .comBank, description: cafe, merchant: "SAMPLE CAFE", minor: minor, counterpart: .category(Ids.eatingOut)))
    }
    for (days, minor) in [(3, -1_250_050), (10, -980_000), (17, -1_430_000), (20, -1_120_000)] as [(Int, Int64)] {
      rows.append(TimelineRow(daysAgo: days, hour: 18, minute: 5, place: .comBank, description: supermarket, merchant: "SAMPLE SUPERMARKET", minor: minor, counterpart: .category(Ids.groceries)))
    }
    rows += [
      TimelineRow(daysAgo: 1, hour: 9, minute: 45, place: .comBank, description: "SAMPLE BAKERY COLOMBO 03 LK", merchant: "SAMPLE BAKERY", minor: -65_000, counterpart: .category(Ids.eatingOut)),
      TimelineRow(daysAgo: 18, hour: 11, minute: 0, place: .comBank, description: "SAMPLE POWER COLOMBO 02 LK", merchant: "SAMPLE POWER", minor: -560_000, counterpart: .category(Ids.utilities)),
      TimelineRow(daysAgo: 17, hour: 6, minute: 12, place: .comBank, description: "EXAMPLEHOST.COM* AB12CD +100****0000 US", merchant: "EXAMPLEHOST.COM", minor: -121_100, counterpart: .category(Ids.subscriptions), original: Money(minor: 350, currency: "USD")),
      TimelineRow(daysAgo: 8, hour: 9, minute: 30, place: .comBank, description: "SAMPLE EMPLOYER SALARY", merchant: nil, minor: 25_000_000, kind: .income, counterpart: .income(Ids.salary), sms: .credit),
      TimelineRow(daysAgo: 8, hour: 10, minute: 0, place: .comBank, description: "SAMPLE LANDLORD", merchant: nil, minor: -6_500_000, counterpart: .category(Ids.rent), sms: nil),
      TimelineRow(daysAgo: 8, hour: 10, minute: 5, place: .comBank, description: "SAMPATH SAVINGS 100000000001", merchant: nil, minor: -5_000_000, kind: .transfer, counterpart: .place(.sampath), sms: nil),
      TimelineRow(daysAgo: 6, hour: 12, minute: 30, place: .comBank, description: "SAMPLE PAYEE", merchant: nil, minor: -1_500_000, kind: .transfer, counterpart: unsorted, question: .transferOrSpend, sms: nil),
      TimelineRow(daysAgo: 6, hour: 12, minute: 31, place: .comBank, description: "IB CEFT CHGS SAMPLE PAYEE", merchant: nil, minor: -2_500, kind: .fee, counterpart: .category(Ids.bankFees), sms: nil),
      TimelineRow(daysAgo: 4, hour: 20, minute: 57, place: .comBank, description: "DIGITAL BANKING DIVISION", merchant: nil, minor: 500_000, kind: .settlement, counterpart: .person(Ids.ama), sms: .credit),
      TimelineRow(daysAgo: 21, hour: 23, minute: 59, place: .comBank, description: "INTEREST", merchant: nil, minor: 12_345, kind: .interest, counterpart: .income(Ids.interest), sms: nil),
      TimelineRow(daysAgo: 19, hour: 11, minute: 30, place: .comBank, description: "SAMPLE WATER BOARD", merchant: "SAMPLE WATER BOARD", minor: -180_000, kind: .sharedBill, counterpart: .split(category: Ids.utilities, person: Ids.ama)),
    ]
    // Sampath savings (AC **0001): texts only, so everything is estimated.
    for (days, hour, minute, minor) in [(1, 8, 14, -165_000), (5, 13, 2, -210_000), (12, 19, 40, -145_000)] as [(Int, Int, Int, Int64)] {
      rows.append(TimelineRow(daysAgo: days, hour: hour, minute: minute, place: .sampath, description: foodApp, merchant: "SAMPLE FOOD APP", minor: minor, counterpart: unsorted, question: foodQuestion))
    }
    rows += [
      TimelineRow(daysAgo: 7, hour: 12, minute: 47, place: .sampath, description: "SAMPLE FOOD DELIVERY 40000002", merchant: "SAMPLE FOOD DELIVERY", minor: -125_000, counterpart: .category(Ids.eatingOut), declinedFirstOnComBank: true),
      TimelineRow(daysAgo: 10, hour: 17, minute: 20, place: .sampath, description: "SAMPLE ATM COLOMBO", merchant: nil, minor: -503_000, kind: .atmWithdrawal, counterpart: .place(.cash), question: .feePattern(feeMinor: 3_000), sms: .atm),
      TimelineRow(daysAgo: 11, hour: 11, minute: 10, place: .sampath, description: "SAMPLE PHARMACY 40000003", merchant: "SAMPLE PHARMACY", minor: -245_000, counterpart: .category(Ids.health)),
      TimelineRow(daysAgo: 21, hour: 10, minute: 0, place: .sampath, description: "SAMPLE PHARMACY 40000003", merchant: "SAMPLE PHARMACY", minor: -95_000, counterpart: .category(Ids.health)),
      TimelineRow(daysAgo: 2, hour: 20, minute: 15, place: .sampath, description: "SAMPLE STORE - NUGEGOD 40000004", merchant: "SAMPLE STORE", minor: -320_000, counterpart: .category(Ids.shopping), projectId: Ids.homeOffice),
    ]
    // ComBank credit (8000000001, card #5678)
    for (days, minor) in [(2, -800_000), (9, -750_000), (16, -820_000)] as [(Int, Int64)] {
      rows.append(TimelineRow(daysAgo: days, hour: 7, minute: 50, place: .credit, description: fuel, merchant: "SAMPLE FUEL STATION", minor: minor, counterpart: .category(Ids.transport)))
    }
    rows += [
      TimelineRow(daysAgo: 14, hour: 12, minute: 0, place: .credit, description: "SAMPLE TELCO PLC", merchant: "SAMPLE TELCO PLC", minor: -400_000, counterpart: .category(Ids.utilities)),
      TimelineRow(daysAgo: 20, hour: 14, minute: 30, place: .credit, description: "SAMPLE HOTEL GALLE LK", merchant: "SAMPLE HOTEL", minor: -2_400_000, counterpart: .category(Ids.eatingOut), question: .neverPosted, neverPosted: true),
      TimelineRow(daysAgo: 5, hour: 19, minute: 10, place: .credit, description: "SAMPLE BOOKSHOP COLOMBO 07 LK", merchant: "SAMPLE BOOKSHOP", minor: -320_000, counterpart: .category(Ids.shopping)),
      TimelineRow(daysAgo: 15, hour: 15, minute: 30, place: .credit, description: "SAMPLE STORE COLOMBO 03 LK", merchant: "SAMPLE STORE", minor: -45_000, counterpart: .category(Ids.shopping)),
      TimelineRow(daysAgo: 14, hour: 16, minute: 0, place: .credit, description: "PUR REV SAMPLE STORE", merchant: "SAMPLE STORE", minor: 45_000, kind: .refund, counterpart: .category(Ids.shopping), sms: nil),
    ]
    // A text naming a card nett does not know: the money waits in Unassigned payment.
    rows.append(TimelineRow(daysAgo: 1, hour: 22, minute: 10, place: .unassigned, description: "SAMPLE ONLINE STORE US", merchant: "SAMPLE ONLINE STORE", minor: -275_000, counterpart: unsorted, question: .routeAccount))
    // Cash (typed in by the owner)
    rows += [
      TimelineRow(daysAgo: 0, hour: 7, minute: 30, place: .cash, description: "Vegetables at the market", merchant: nil, minor: -120_000, counterpart: .category(Ids.groceries), receipt: true, sms: nil),
      TimelineRow(daysAgo: 1, hour: 18, minute: 0, place: .cash, description: "Bus", merchant: nil, minor: -6_000, counterpart: .category(Ids.transport), sms: nil),
      TimelineRow(daysAgo: 2, hour: 16, minute: 0, place: .cash, description: "Tea and short eats", merchant: nil, minor: -15_000, counterpart: .category(Ids.eatingOut), sms: nil),
      TimelineRow(daysAgo: 3, hour: 8, minute: 0, place: .cash, description: "Newspaper", merchant: nil, minor: -10_000, counterpart: .category(Ids.shopping), sms: nil),
      TimelineRow(daysAgo: 5, hour: 17, minute: 30, place: .cash, description: "King coconut", merchant: nil, minor: -20_000, counterpart: .category(Ids.eatingOut), sms: nil),
      TimelineRow(daysAgo: 8, hour: 12, minute: 0, place: .cash, description: "Gift for Nimal", merchant: nil, minor: -250_000, counterpart: .category(Ids.gifts), note: "Birthday", sms: nil),
      TimelineRow(daysAgo: 9, hour: 9, minute: 0, place: .cash, description: "Cash, untracked", merchant: nil, minor: -60_000, kind: .cashGap, counterpart: .category(Ids.cashUntracked), sms: nil),
      TimelineRow(daysAgo: 12, hour: 13, minute: 0, place: .cash, description: "Lunch with Kamal", merchant: nil, minor: -180_000, kind: .sharedBill, counterpart: .split(category: Ids.eatingOut, person: Ids.kamal), sms: nil),
      TimelineRow(daysAgo: 15, hour: 19, minute: 0, place: .cash, description: "Dinner", merchant: nil, minor: -240_000, counterpart: .category(Ids.eatingOut), sms: nil),
      TimelineRow(daysAgo: 19, hour: 10, minute: 0, place: .cash, description: "Hardware shop", merchant: nil, minor: -85_000, counterpart: .category(Ids.shopping), projectId: Ids.homeOffice, sms: nil),
    ]
    // Genie wallet (typed in)
    rows += [
      TimelineRow(daysAgo: 3, hour: 21, minute: 10, place: .genie, description: "SAMPLE TAXI", merchant: "SAMPLE TAXI", minor: -45_000, counterpart: .category(Ids.transport), sms: nil),
      TimelineRow(daysAgo: 7, hour: 8, minute: 30, place: .genie, description: "SAMPLE TAXI", merchant: "SAMPLE TAXI", minor: -62_000, counterpart: .category(Ids.transport), sms: nil),
      TimelineRow(daysAgo: 14, hour: 22, minute: 5, place: .genie, description: "SAMPLE TAXI", merchant: "SAMPLE TAXI", minor: -38_000, counterpart: .category(Ids.transport), sms: nil),
      TimelineRow(daysAgo: 6, hour: 12, minute: 0, place: .genie, description: "Mobile reload", merchant: nil, minor: -50_000, counterpart: .category(Ids.utilities), sms: nil),
    ]
    return rows
  }()

  /// Rule ids that filed the matching rows (they show "Filed by rule").
  static func ruleFiling(_ row: TimelineRow) -> RuleRef? {
    switch row.merchant {
    case "SAMPLE SUPERMARKET": RuleRef(id: Ids.supermarketRule, summary: supermarketRuleSummary)
    case "SAMPLE POWER": RuleRef(id: Ids.powerRule, summary: powerRuleSummary)
    default: nil
    }
  }

  static let supermarketRuleSummary = #"Merchant equals "SAMPLE SUPERMARKET" -> Groceries"#
  static let powerRuleSummary = #"Description contains "SAMPLE POWER" on ComBank -> Utilities"#

  // MARK: - Building transactions and questions

  /// The sample timeline, newest first, and the open questions it raises.
  static func buildTimeline() -> (transactions: [TransactionDetail], questions: [MockQuestion]) {
    var serial = 0
    func next(_ prefix: String) -> String {
      serial += 1
      return uuid(prefix, serial)
    }
    var transactions: [TransactionDetail] = []
    var questions: [MockQuestion] = []
    var statementSeq = 0
    let ordered = timelineRows.sorted {
      ($0.daysAgo, -($0.hour * 60 + $0.minute)) < ($1.daysAgo, -($1.hour * 60 + $1.minute))
    }
    for row in ordered {
      let id = next("d1")
      let occurredAt = instant(daysAgo: row.daysAgo, hour: row.hour, minute: row.minute)
      let confirmedByStatement = row.place.verifiedDaysAgo.map { row.daysAgo >= $0 } ?? false
      let manual = row.place == .cash || row.place == .genie
      let state: TxnState =
        row.neverPosted ? .needsReview : (manual || confirmedByStatement ? .confirmed : .estimated)
      let source: TxnSource = manual ? .manual : (row.sms == nil ? .statement : .sms)
      let postedDate = confirmedByStatement && !row.neverPosted ? date(daysAgo: max(row.daysAgo - 1, 0)) : nil

      var evidence: [EvidenceView] = []
      if let style = row.sms, !manual {
        evidence.append(
          EvidenceView(
            id: next("71"), role: .sms,
            sms: .init(sender: row.place == .sampath ? "SAMPATHTXN" : "COMBANK", text: smsText(row, style: style), receivedAt: occurredAt.addingTimeInterval(95)),
            createdAt: occurredAt.addingTimeInterval(96)))
      }
      if confirmedByStatement, !row.neverPosted, let importId = row.place.importId, let posted = postedDate {
        statementSeq += 1
        evidence.append(
          EvidenceView(
            id: next("71"), role: .statementRow,
            statementRow: .init(
              importId: importId, fileName: row.place == .comBank ? "combank-nov-2026.csv" : "combank-credit-nov-2026.csv",
              seq: statementSeq, txnDate: posted, valueDate: date(daysAgo: row.daysAgo),
              description: statementDescription(row), amount: lkr(row.minor), balance: nil),
            createdAt: instant(daysAgo: 1, hour: 15, minute: 30)))
      }
      if manual {
        evidence.append(EvidenceView(id: next("71"), role: .manual, note: row.note, createdAt: occurredAt))
      }
      if row.receipt {
        evidence.append(
          EvidenceView(
            id: next("71"), role: .receipt,
            photo: .init(url: "https://example.invalid/receipts/\(id).jpg", mimeType: "image/jpeg"),
            createdAt: occurredAt.addingTimeInterval(60)))
      }

      let lines = buildLines(row, state: state, postedDate: postedDate, next: next)
      let hasQuestion = row.question != nil
      let item = TransactionListItem(
        id: id, kind: row.kind, state: state, source: source, purchaseDate: date(daysAgo: row.daysAgo),
        postedDate: postedDate, occurredAt: manual ? nil : occurredAt, description: row.description,
        merchant: row.merchant, account: row.place == .unassigned ? nil : NamedRef(id: row.place.id, name: row.place.name),
        amount: lkr(row.minor), counterpartLabel: label(for: row.counterpart, minor: row.minor), projectId: row.projectId,
        confidence: hasQuestion ? 50 : (state == .confirmed ? 100 : 80), hasOpenQuestion: hasQuestion,
        original: row.original)

      var events: [TransactionEvent] = []
      if row.declinedFirstOnComBank {
        events.append(
          TransactionEvent(
            kind: .declined, at: occurredAt.addingTimeInterval(-240), accountName: Place.comBank.name,
            text: "Declined on ComBank debit (insufficient funds), then paid with Sampath savings."))
      }
      let questionId = row.question.map { _ in next("e1") }
      let detail = TransactionDetail(
        item, lines: lines, evidence: evidence, events: events, rule: ruleFiling(row),
        reviewReason: row.neverPosted ? "never_posted" : nil, note: row.note,
        fxRatePpm: row.original == nil ? nil : 346_000_000, questionId: questionId)
      transactions.append(detail)
      if let seed = row.question, let questionId {
        questions.append(question(questionId, seed: seed, row: row, item: item))
      }
    }
    // Links both ways: a fee to its transfer, a refund to its purchase.
    for index in transactions.indices {
      let target: TransactionDetail?
      let kind: TransactionLinkKind
      switch transactions[index].kind {
      case .fee:
        target = transactions.first { $0.description == "SAMPLE PAYEE" }
        kind = .feeOf
      case .refund:
        target = transactions.first { $0.merchant == transactions[index].merchant && $0.kind == .purchase }
        kind = .refundOf
      default:
        continue
      }
      guard let target, let targetIndex = transactions.firstIndex(where: { $0.id == target.id }) else { continue }
      transactions[index].links.append(
        TransactionLink(kind: kind, direction: .to, transactionId: target.id, description: target.description))
      transactions[targetIndex].links.append(
        TransactionLink(
          kind: kind, direction: .from, transactionId: transactions[index].id,
          description: transactions[index].description))
    }
    // Two questions that are not about a transaction: the weekly cash count and payday savings.
    questions.append(
      MockQuestion(
        card: QuestionCard(
          id: uuid("e1", 900), kind: .cashCount, prompt: "How much cash do you have right now?",
          detail: "Last counted \(shortDate(daysAgo: 9)). Counting keeps Cash honest.",
          options: [QuestionOption(id: "a", label: "Count my cash", action: .cashCount, rulable: false)],
          bestOptionId: "a", amount: nil, transaction: nil, createdAt: instant(daysAgo: 0, hour: 7, minute: 0)),
        groupKey: nil, groupLabel: nil))
    questions.append(
      MockQuestion(
        card: QuestionCard(
          id: uuid("e1", 901), kind: .savingsTransfer, prompt: "Payday: move Rs 50,000.00 to Sampath savings first?",
          detail: "Your plan saves Rs 50,000.00 each cycle.",
          options: [
            QuestionOption(id: "a", label: "Move Rs 50,000.00 to savings", action: .confirmSavings(amountMinor: 5_000_000), rulable: false),
            QuestionOption(id: "b", label: "Skip this cycle", action: .skipSavings, rulable: false),
          ],
          bestOptionId: "a", amount: lkr(5_000_000), urgent: true, transaction: nil,
          createdAt: instant(daysAgo: 8, hour: 9, minute: 31)),
        groupKey: nil, groupLabel: nil))
    return (transactions, questions)
  }

  private static func buildLines(
    _ row: TimelineRow, state: TxnState, postedDate: String?, next: (String) -> String
  ) -> [LineView] {
    let clear: ClearState = state == .confirmed && row.place.verifiedDaysAgo != nil ? .cleared : .pending
    var lines = [
      LineView(
        id: next("81"), accountId: row.place.id, accountName: row.place.name, accountKind: row.place.kind,
        amount: lkr(row.minor), clearState: row.place.kind == .cash || row.place.kind == .wallet ? nil : clear,
        clearedOn: clear == .cleared ? postedDate : nil),
    ]
    switch row.counterpart {
    case .category(let id):
      lines.append(LineView(id: next("81"), accountId: id, accountName: name(of: id) ?? "", accountKind: .expense, amount: lkr(-row.minor)))
    case .income(let id):
      lines.append(LineView(id: next("81"), accountId: id, accountName: name(of: id) ?? "", accountKind: .income, amount: lkr(-row.minor)))
    case .person(let id):
      lines.append(LineView(id: next("81"), accountId: id, accountName: name(of: id) ?? "", accountKind: .person, amount: lkr(-row.minor)))
    case .place(let place):
      lines.append(LineView(id: next("81"), accountId: place.id, accountName: place.name, accountKind: place.kind, amount: lkr(-row.minor), clearState: .pending))
    case .split(let category, let person):
      let half = -row.minor / 2
      lines.append(LineView(id: next("81"), accountId: category, accountName: name(of: category) ?? "", accountKind: .expense, amount: lkr(half)))
      lines.append(LineView(id: next("81"), accountId: person, accountName: name(of: person) ?? "", accountKind: .person, amount: lkr(-row.minor - half), memo: "Their share"))
    }
    return lines
  }

  /// The counterpart summary lists show ('Groceries', 'Ama paid you back', 'To Sampath savings').
  static func label(for counterpart: Counterpart, minor: Int64) -> String {
    switch counterpart {
    case .category(let id), .income(let id): return name(of: id) ?? "Uncategorised"
    case .person(let id):
      let person = name(of: id) ?? "Someone"
      return minor > 0 ? "\(person) paid you back" : "\(person) owes you"
    case .place(let place): return minor > 0 ? "From \(place.name)" : "To \(place.name)"
    case .split(let category, let person):
      return "\(name(of: category) ?? "Split"), half with \(name(of: person) ?? "someone")"
    }
  }

  private static func statementDescription(_ row: TimelineRow) -> String {
    switch row.kind {
    case .purchase, .sharedBill: "PURCHASE   " + (row.merchant ?? row.description)
    default: row.description
    }
  }

  /// The bank text this row came from, in the bank's format (docs/bank-formats.md).
  static func smsText(_ row: TimelineRow, style: SMSStyle) -> String {
    let amount = MoneyFormatter.plain(minor: row.minor, currency: currency)
    let day = today.adding(days: -row.daysAgo)
    let twoDigit = { (value: Int) in value < 10 ? "0\(value)" : "\(value)" }
    let hour12 = row.hour % 12 == 0 ? 12 : row.hour % 12
    let shortStamp = "\(twoDigit(day.day))/\(twoDigit(day.month))/\(twoDigit(day.year % 100)) \(twoDigit(hour12)):\(twoDigit(row.minute)) \(row.hour < 12 ? "AM" : "PM")"
    let longStamp = "\(twoDigit(day.day))/\(twoDigit(day.month))/\(day.year) \(twoDigit(row.hour)):\(twoDigit(row.minute)):01"
    let currencyCode = row.original?.currency ?? currency
    let stated = row.original.map { MoneyFormatter.plain(minor: $0.minor, currency: $0.currency) } ?? amount
    switch (row.place, style) {
    case (.sampath, .atm):
      return "LKR \(amount) debited from AC **0001 via ATM at \(row.description)\n\(longStamp)\nTo Inq Call 0112303050\nGet protected -Do not Share OTP"
    case (.sampath, _):
      return "LKR \(amount) debited from AC **0001 via POS at \(row.description)\n\(longStamp)\nTo Inq Call 0112303050\nGet protected -Do not Share OTP"
    case (_, .credit):
      return "Credit for Rs. \(amount) to 8000000001 at \(twoDigit(row.hour)):\(twoDigit(row.minute)) at \(row.description)"
    case (_, .atm):
      return "Withdrawal at \(row.description) for LKR \(amount) on \(shortStamp) from card ending #1234."
    case (.credit, .purchase):
      return "Dear Cardholder, Purchase at \(row.description) for \(currencyCode) \(stated) on \(shortStamp) has been authorised on your credit card ending #5678."
    case (.unassigned, .purchase):
      return "Dear Cardholder, Purchase at \(row.description) for LKR \(amount) on \(shortStamp) has been authorised on your debit card ending #9999."
    default:
      return "Dear Cardholder, Purchase at \(row.description) for \(currencyCode) \(stated) on \(shortStamp) has been authorised on your debit card ending #1234."
    }
  }

  private static func question(_ id: String, seed: QuestionSeed, row: TimelineRow, item: TransactionListItem) -> MockQuestion {
    let amount = lkr(row.minor < 0 ? -row.minor : row.minor)
    let money = MoneyFormatter.format(amount)
    let when = shortDate(daysAgo: row.daysAgo)
    let other = QuestionOption(id: "other", label: "Something else", action: .somethingElse, rulable: false)
    let card: QuestionCard
    var groupKey: String?
    var groupLabel: String?
    switch seed {
    case .categorize(let group, let best, let alternate):
      groupKey = group.map { "merchant:\($0)" }
      groupLabel = group
      card = QuestionCard(
        id: id, kind: .categorize, prompt: "\(money) at \(row.merchant ?? row.description) on \(when). What was it?",
        options: [
          QuestionOption(id: "a", label: name(of: best) ?? "", action: .classify(.categorize(categoryId: best)), rulable: true),
          QuestionOption(id: "b", label: name(of: alternate) ?? "", action: .classify(.categorize(categoryId: alternate)), rulable: true),
          other,
        ],
        bestOptionId: "a", amount: amount, transaction: item, createdAt: item.occurredAt ?? now)
    case .transferOrSpend:
      card = QuestionCard(
        id: id, kind: .transferOrSpend, prompt: "\(money) to SAMPLE PAYEE on \(when). Where did it go?",
        detail: "Transfers between your own accounts don't count as spending.",
        options: [
          QuestionOption(id: "a", label: "Transfer to Sampath savings", action: .classify(.transfer(toAccountId: Ids.sampath)), rulable: true),
          QuestionOption(id: "b", label: "Rent", action: .classify(.categorize(categoryId: Ids.rent)), rulable: true),
          QuestionOption(id: "c", label: "Ama owes me", action: .classify(.person(personId: Ids.ama)), rulable: true),
          other,
        ],
        bestOptionId: "a", amount: amount, transaction: item, createdAt: instant(daysAgo: 1, hour: 15, minute: 31))
    case .feePattern(let feeMinor):
      card = QuestionCard(
        id: id, kind: .feePattern,
        prompt: "\(money) from the ATM on \(when). Was \(MoneyFormatter.format(lkr(feeMinor))) of it a fee?",
        detail: "Sampath adds its ATM fee to the withdrawal. nett asks once per new amount.",
        options: [
          QuestionOption(id: "a", label: "Yes, \(MoneyFormatter.format(lkr(feeMinor))) was a fee", action: .feeSplit(feeMinor: feeMinor), rulable: false),
          QuestionOption(id: "b", label: "No, it was all cash", action: .noFee, rulable: false),
        ],
        bestOptionId: "a", amount: amount, transaction: item, createdAt: item.occurredAt ?? now)
    case .neverPosted:
      card = QuestionCard(
        id: id, kind: .neverPosted, prompt: "\(money) at \(row.merchant ?? row.description) on \(when) never showed up on a statement.",
        detail: "Hotels often hold an amount and release it.",
        options: [
          QuestionOption(id: "a", label: "It never went through", action: .void(reason: "Never posted"), rulable: false),
          QuestionOption(id: "b", label: "It's still pending", action: .keep, rulable: false),
        ],
        bestOptionId: "a", amount: amount, urgent: true, transaction: item, createdAt: instant(daysAgo: 1, hour: 15, minute: 31))
    case .routeAccount:
      card = QuestionCard(
        id: id, kind: .routeAccount, prompt: "A text named a card ending #9999. Which account is it?",
        detail: "\(money) at \(row.merchant ?? row.description) is waiting in \(unassignedName).",
        options: [
          QuestionOption(id: "a", label: "ComBank credit", action: .routeAccount(accountId: Ids.comBankCredit), rulable: false),
          QuestionOption(id: "b", label: "A new ComBank card", action: .newAccount(kind: .creditCard, bankCode: "combank"), rulable: false),
          QuestionOption(id: "c", label: "Not mine, ignore it", action: .void(reason: "Not my card"), rulable: false),
        ],
        bestOptionId: "a", amount: amount, urgent: true, transaction: item, createdAt: item.occurredAt ?? now)
    }
    return MockQuestion(card: card, groupKey: groupKey, groupLabel: groupLabel)
  }
}

/// An open question in the mock, with the merchant group it belongs to (if any).
struct MockQuestion: Hashable, Sendable {
  var card: QuestionCard
  var groupKey: String?
  var groupLabel: String?
}
