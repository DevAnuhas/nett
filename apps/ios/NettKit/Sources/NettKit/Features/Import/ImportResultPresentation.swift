import Foundation

/// Everything the result screen says about an import, ported from the web
/// (`apps/web/src/lib/import/result.ts`, `components/import/{reconciled,held,failed}-result.tsx`).
/// The app's `ImportResultScreen` and the share extension's result view both render it, so they
/// can never disagree.
public struct ImportResultPresentation: Equatable, Sendable {
  public enum Tone: Equatable, Sendable {
    /// Reconciled to the cent (or the same file again, which was).
    case reconciled
    /// Held: nothing in the ledger changed; here is why.
    case held
    /// No bank format matched the file.
    case failed
  }

  public enum FactValue: Equatable, Sendable {
    case money(Money)
    case text(String)
  }

  /// A labelled number ("Difference: Rs 300.00"); `label` is empty for the 2nd and 3rd suspect row.
  public struct Fact: Equatable, Sendable {
    public var label: String
    public var value: FactValue
    public var emphasis: Bool
  }

  /// One line of "What happened"; `attention` marks what needs the owner.
  public struct SummaryLine: Equatable, Sendable {
    public var text: String
    public var attention: Bool
  }

  public var tone: Tone
  public var title: String
  /// The sentence under the title.
  public var lead: String
  /// Held: "<account>, <period>".
  public var context: String?
  /// Held: why it stopped.
  public var why: String?
  /// Held: the numbers; reconciled: opening and closing balance.
  public var facts: [Fact]
  /// Reconciled: "Verified to 30 Nov".
  public var verifiedTo: String?
  /// Reconciled: "What happened", only counts above zero.
  public var happened: [SummaryLine]
  /// Held: "What to do".
  public var nextStep: String?
  /// The button that imports again, named for the next step.
  public var retryLabel: String
  /// "Answer the question" / "Answer 3 questions" when the import raised questions.
  public var questionsLabel: String?
  /// Failed: the formats nett reads.
  public var readableFormats: [String]
  /// The same bytes were imported before; this is that import.
  public var banner: String?
  /// "See the transactions" opens this place's timeline.
  public var accountId: String?

  /// The haptic for the outcome: success when reconciled, warning otherwise (owner question C4).
  public var isSuccess: Bool { tone == .reconciled }

  public static let duplicateBanner = "You imported this exact file before. Nothing changed; this is that import."
  public static let readableFormatList = [
    "ComBank: the CSV statement from Internet Banking", "Sampath: the XLSX statement from Vishwa",
  ]

  // MARK: - Building

  /// The words for `result`. `duplicate` marks a result shown because the same file came again.
  public init(_ result: ImportResult, today: LocalDate, duplicate: Bool = false) {
    let period = TimelineText.period(start: result.periodStart, end: result.periodEnd, today: today)
    accountId = result.account?.id
    banner = duplicate || result.status == .duplicateFile ? Self.duplicateBanner : nil
    readableFormats = []
    context = nil
    why = nil
    nextStep = nil
    verifiedTo = nil
    happened = []
    questionsLabel = nil
    switch result.status {
    case .unknown:
      tone = .held
      title = "Imported by a newer nett"
      lead = "Update the app to see what this import did. Nothing is lost."
      facts = []
      retryLabel = "Import another"
    case .reconciled, .duplicateFile:
      tone = .reconciled
      title = "Reconciled to the cent"
      let place = [result.account?.name ?? "Statement", period].compactMap { $0 }.joined(separator: ", ")
      lead = "\(place). Every row adds up and your ledger now agrees with the bank."
      facts = [
        result.opening.map { Fact(label: "Opening balance", value: .money($0), emphasis: false) },
        result.closing.map { Fact(label: "Closing balance", value: .money($0), emphasis: false) },
      ].compactMap { $0 }
      verifiedTo = result.verifiedAsOf.map { "Verified to \(DayText.shortDate($0, today: today))" }
      happened = result.summary.map(Self.summaryLines) ?? []
      let questions = result.summary?.questionsRaised ?? 0
      questionsLabel = questions == 0 ? nil : questions == 1 ? "Answer the question" : "Answer \(questions) questions"
      retryLabel = "Import another"
    case .held:
      tone = .held
      let held = Self.heldExplanation(result, today: today)
      title = held.title
      lead = "Here’s why. Nothing in your ledger was changed."
      context = [result.account?.name ?? "Unknown account", period].compactMap { $0 }.joined(separator: ", ")
      why = held.why
      facts = held.facts
      nextStep = held.nextStep
      retryLabel = held.action
    case .failed:
      tone = .failed
      title = "nett couldn’t read this file"
      lead = "It was kept, but no bank format matched it, so nothing in your ledger changed."
      facts = []
      readableFormats = Self.readableFormatList
      retryLabel = "Try another file"
    }
  }

  /// The status as a short label, for the history list.
  public static func statusLabel(_ status: ImportStatus) -> String {
    switch status {
    case .reconciled: "Reconciled"
    case .duplicateFile: "Already imported"
    case .held: "Held"
    case .failed: "Not read"
    case .unknown: "Imported"
    }
  }

  // MARK: - What happened

  static func summaryLines(_ summary: ImportSummary) -> [SummaryLine] {
    var lines: [SummaryLine] = []
    func add(_ count: Int, _ one: String, _ many: String, _ rest: String, attention: Bool = false) {
      guard count > 0 else { return }
      lines.append(SummaryLine(text: "\(count) \(count == 1 ? one : many) \(rest)", attention: attention))
    }
    add(summary.rows, "row", "rows", "checked against the running balance")
    add(summary.matchedEstimates, "SMS estimate", "SMS estimates", "confirmed")
    add(summary.created, "transaction", "transactions", "added that no SMS had shown")
    add(summary.skippedDuplicates, "row was", "rows were", "already in nett from an earlier statement")
    add(summary.feeLines, "bank fee", "bank fees", "recorded")
    add(summary.feesSplit, "ATM fee", "ATM fees", "separated from the cash")
    add(summary.transfersPaired, "transfer", "transfers", "between your accounts paired")
    add(summary.refundsLinked, "refund", "refunds", "linked to the purchase")
    add(summary.fxReplaced, "foreign purchase", "foreign purchases", "set to the rupee amount charged")
    add(summary.flaggedNeverPosted, "estimate", "estimates", "never reached the statement", attention: true)
    add(summary.questionsRaised, "question", "questions", "for you", attention: true)
    if summary.openingAdjusted {
      lines.append(SummaryLine(text: "Opening balance set from this first statement", attention: false))
    }
    return lines
  }

  // MARK: - Why it was held

  struct Held: Equatable {
    var title: String
    var why: String
    var facts: [Fact]
    var nextStep: String
    var action: String
  }

  /// "Held: Rs 300.00 doesn’t add up", or `fallback` when there is no amount.
  static func heldTitle(_ amount: Money?, fallback: String) -> String {
    guard let amount else { return fallback }
    return "Held: \(MoneyFormatter.format(amount.magnitude)) doesn’t add up"
  }

  static func heldExplanation(_ result: ImportResult, today: LocalDate) -> Held {
    let account = result.account?.name ?? "this account"
    let date = { (text: String) in DayText.shortDate(text, today: today) }
    let money = { (label: String, value: Money, emphasis: Bool) in Fact(label: label, value: .money(value), emphasis: emphasis) }
    let fileFallback = "Held: the file doesn’t add up"
    let freshFile = "Download the statement again and import the fresh file."

    switch result.selfCheck?.failure {
    case .rowBalance(let row)?:
      let description = row.description.split(whereSeparator: \.isWhitespace).joined(separator: " ")
      return Held(
        title: heldTitle(row.difference, fallback: fileFallback),
        why: "Row \(row.seq) (\(date(row.txnDate)), \(description)) prints a balance that the rows above it do not produce.",
        facts: [
          money("The rows above add up to", row.expected, false), money("The statement prints", row.printed, false),
          money("Difference", row.difference, true),
        ],
        nextStep:
          "\(freshFile) If the same row is wrong, the bank’s export is at fault: keep this file and ask the bank.",
        action: "Import a fresh file")
    case .closing(let closing)?:
      return Held(
        title: heldTitle(closing.difference, fallback: fileFallback),
        why: "The rows do not reach the closing balance the statement prints.",
        facts: [
          money("The rows add up to", closing.expected, false), money("The statement closes at", closing.printed, false),
          money("Difference", closing.difference, true),
        ],
        nextStep: freshFile, action: "Import a fresh file")
    case .unknown?, nil:
      break
    }

    switch result.heldReason {
    case .openingMismatch(let reason)?:
      return Held(
        title: heldTitle(reason.difference, fallback: "Held: the opening balance does not match"),
        why: "This statement does not start where the verified history of \(account) ends. Usually a statement in between is missing.",
        facts: [
          money("This statement opens at", reason.statementOpening, false),
          money("Verified by nett on \(date(reason.ledgerVerifiedAsOf))", reason.ledgerVerifiedBalance, false),
          money("Difference", reason.difference, true),
        ],
        nextStep: "Import the statement that covers the days after \(date(reason.ledgerVerifiedAsOf)) first, then this one again.",
        action: "Import the missing statement")
    case .closingMismatch(let reason)?:
      let suspects = reason.suspects.prefix(3).enumerated().map { index, suspect in
        Fact(label: index == 0 ? "Rows to look at" : "", value: .text(suspect), emphasis: false)
      }
      return Held(
        title: heldTitle(reason.difference, fallback: "Held: the closing balance does not match"),
        why: "After applying every row, nett’s ledger would not close where the statement does. This is nett’s fault, not yours, and it has been recorded.",
        facts: [
          money("The statement closes at", reason.statementClosing, false),
          money("nett would close at", reason.ledgerClosing, false), money("Difference", reason.difference, true),
        ] + suspects,
        nextStep: "Nothing was changed. Try again later, or ask your agent to look at the rows above.",
        action: "Import another file")
    case .olderThanVerified(let reason)?:
      return Held(
        title: "Held: already verified",
        why: "\(account) is verified to \(date(reason.verifiedAsOf)), and this statement ends on \(date(reason.lastRowDate)). It has nothing new.",
        facts: [], nextStep: "Import a statement that ends after the verified date.", action: "Import a newer statement")
    case .beforeTrackFrom(let reason)?:
      return Held(
        title: "Held: before nett starts counting",
        why: "nett starts counting from \(date(reason.trackFrom)), and this statement ends on \(date(reason.lastRowDate)). Nothing was imported.",
        facts: [], nextStep: "Import a statement that covers \(date(reason.trackFrom)) or later.",
        action: "Import another file")
    case .unknownAccount(_, let accountRef)?:
      return Held(
        title: "Held: account not set up yet",
        why: "This statement is for account \(accountRef), which nett does not know yet.",
        facts: [], nextStep: "Add it as an account, then import this file again.", action: "Import another file")
    case .currencyMismatch?:
      return Held(
        title: "Held: different currency",
        why: "The statement is in a different currency from the account it names.",
        facts: [], nextStep: "Check you picked the right statement for this account.", action: "Import another file")
    case .selfCheckFailed?, .unsupported?, .unknown?, nil:
      return Held(
        title: heldTitle(result.difference, fallback: fileFallback),
        why: result.heldReason?.message ?? "The statement does not add up with itself.",
        facts: [], nextStep: freshFile, action: "Import a fresh file")
    }
  }
}

/// How far a statement place is verified, for the Import screen's "Verified so far" (the web's
/// `verificationChips`).
public struct VerificationChips: Equatable, Sendable {
  /// "Verified to 30 Nov" or "No statement yet".
  public var verified: String
  /// The verification is older than 7 days (shown amber).
  public var isStale: Bool
  public var isVerified: Bool
  /// "Estimated since 1 Dec" or "3 estimates", when there are estimates after it.
  public var estimates: String?

  public init(_ account: ImportStatusView.AccountStatus, today: LocalDate) {
    if let verifiedAsOf = account.verifiedAsOf, LocalDate(verifiedAsOf) != nil {
      verified = "Verified to \(DayText.shortDate(verifiedAsOf, today: today))"
      isStale = DayText.isStale(verifiedAsOf, today: today)
      isVerified = true
    } else {
      verified = "No statement yet"
      isStale = false
      isVerified = false
    }
    if account.pendingCount > 0 {
      estimates =
        account.estimatedSince.map { "Estimated since \(DayText.shortDate($0, today: today))" }
        ?? "\(account.pendingCount) \(account.pendingCount == 1 ? "estimate" : "estimates")"
    } else {
      estimates = nil
    }
  }
}
