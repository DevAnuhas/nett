import Foundation
import Observation

/// Words for a cash count (docs/ARCHITECTURE.md §5.4): the gap explained live while typing, the
/// outcome-named button, and the result (web `lib/cash/summary.ts`). `gap = expected − counted`:
/// positive is untracked spending, negative is cash found, zero posts nothing.
public enum CashCountWording {
  /// The result's tone.
  public enum Tone: Hashable, Sendable { case match, short, over }

  /// What a recorded count means (web `cashCountSummary`).
  public struct Summary: Hashable, Sendable {
    public let tone: Tone
    public let title: String
    public let detail: String
    /// The size of the gap, never negative: the title says which way it goes.
    public let gap: Money
  }

  /// The sentence under the keypad, before anything is recorded (the preview of trust rule 2):
  /// `Rs 500.00 less than expected: recorded as untracked cash spending`.
  public static func preview(expected: Money, counted: Money) -> String {
    let gap = expected.minor - counted.minor
    if gap == 0 { return "Same as expected: nothing is posted, the count is saved." }
    let size = MoneyFormatter.format(Money(minor: gap, currency: counted.currency).magnitude)
    return gap > 0
      ? "\(size) less than expected: recorded as untracked cash spending"
      : "\(size) more than expected: recorded as cash found"
  }

  /// The primary button: `Record Rs 4,500.00 counted`.
  public static func recordLabel(counted: Money) -> String {
    "Record \(MoneyFormatter.format(counted)) counted"
  }

  public static func summary(_ result: CashCountResult) -> Summary {
    let gap = result.gap
    if gap.minor == 0 {
      return Summary(tone: .match, title: "Matches to the cent", detail: "Your wallet and Nett agree.", gap: gap)
    }
    if gap.minor > 0 {
      return Summary(
        tone: .short, title: "\(MoneyFormatter.format(gap)) went untracked",
        detail: "Filed as Cash, untracked, so the balance matches your wallet. Count again any time.", gap: gap)
    }
    let extra = gap.negated
    return Summary(
      tone: .over, title: "\(MoneyFormatter.format(extra)) more than expected",
      detail: "Recorded so the balance matches your wallet. A payment into cash may be missing.", gap: extra)
  }

  /// The Undo snackbar's message after a count that posted a transaction (proposed: Undo voids
  /// that transaction; the count itself stays in the history, and the toast says so).
  public static func undoMessage(_ result: CashCountResult) -> String {
    let counted = MoneyFormatter.format(result.counted)
    switch summary(result).tone {
    case .match: return "Counted \(counted)"
    case .short: return "Counted \(counted) · \(MoneyFormatter.format(result.gap)) untracked\(keptNote)"
    case .over: return "Counted \(counted) · \(MoneyFormatter.format(result.gap.negated)) found\(keptNote)"
    }
  }

  /// A count answered from Questions that posted a gap (the answer names no gap amount).
  public static func undoMessage(counted: Money) -> String {
    "Counted \(MoneyFormatter.format(counted))\(keptNote)"
  }

  /// What Undo leaves: it voids the gap's transaction, not the count.
  static let keptNote = " · Undo keeps the count in history"

  /// What nett expects in the wallet: the cash wallet's balance in `currency` (zero when none).
  public static func expectedCash(in accounts: [AccountSummary], currency: String) -> Money {
    let place = CashCountModel.cashPlace(in: accounts, id: nil)
    return place?.balances.first { $0.currency == currency } ?? Money(minor: 0, currency: currency)
  }

  /// The reason sent when Undo voids the count's transaction.
  public static let undoReason = "Cash count undone"
}

/// The cash count sheet: the cash place's expected balance, the keypad, recording, and Undo.
@Observable
@MainActor
public final class CashCountModel {
  private let api: any NettAPI
  /// The place asked for; nil counts the cash wallet.
  public let requestedAccountId: String?
  public private(set) var place: AccountSummary?
  /// What the keypad holds, in the place's currency.
  public var input: AmountInput
  public private(set) var result: CashCountResult?
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?
  public private(set) var isRecording = false

  public init(api: any NettAPI, accountId: String? = nil) {
    self.api = api
    requestedAccountId = accountId
    input = AmountInput(currency: "LKR")
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    do {
      let accounts = try await api.accounts().accounts
      guard let found = Self.cashPlace(in: accounts, id: requestedAccountId) else {
        loadError = .notFound("There is no cash place to count.")
        return
      }
      place = found
      if input.currency != currency { input = AmountInput(currency: currency) }
      loadError = nil
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// The requested place when it is cash, else the cash wallet, else the first cash place.
  nonisolated public static func cashPlace(in accounts: [AccountSummary], id: String?) -> AccountSummary? {
    let cash = accounts.filter { $0.kind == .cash && !$0.archived }
    if let id { return cash.first { $0.id == id } }
    return cash.first { $0.systemRole == .cashWallet } ?? cash.first
  }

  public var currency: String { place?.currency ?? place?.balances.first?.currency ?? "LKR" }

  /// What nett expects in the wallet: the place's balance in its currency.
  public var expected: Money {
    place?.balances.first { $0.currency == currency } ?? Money(minor: 0, currency: currency)
  }

  /// The live sentence; nil until something is typed.
  public var preview: String? {
    input.isEmpty ? nil : CashCountWording.preview(expected: expected, counted: input.money)
  }

  public var recordLabel: String {
    input.isEmpty ? "Record count" : CashCountWording.recordLabel(counted: input.money)
  }

  public var canRecord: Bool { place != nil && !input.isEmpty && !isRecording && result == nil }

  /// Records the count once. The result says what was posted.
  public func record() async throws(APIError) {
    guard let place, canRecord else { return }
    isRecording = true
    defer { isRecording = false }
    let api = self.api
    let request = RecordCashCountInput(countedMinor: input.minor, accountId: place.id)
    result = try await placesCall { try await api.recordCashCount(request) }
  }

  /// Undo (proposed): voids the transaction the count posted. Nothing to undo after a match.
  public func undo() async throws(APIError) {
    guard let transactionId = result?.transactionId else { return }
    let api = self.api
    try await placesCall { try await api.voidTransaction(id: transactionId, reason: CashCountWording.undoReason) }
  }
}
