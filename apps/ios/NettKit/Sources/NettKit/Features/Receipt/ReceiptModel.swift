import Foundation
import Observation

/// The Receipt photo form of the Add sheet (docs/ARCHITECTURE.md §5.3): a photo from the library or
/// the camera, re-encoded on the phone (`ReceiptEncoder`), shown as a preview with what the owner
/// types about it, then "Attach receipt" (`attachReceipt`).
///
/// nett never reads images: the total is typed. The server needs it to file a receipt that is not
/// attached to an existing transaction, so the form asks for it. Merchant, date, category and the
/// paying place are optional (without a place the payment waits for its SMS or statement row to
/// join it). A receipt that made a new transaction offers Undo (void it); one that joined an
/// existing payment cannot be detached, so the preview before the tap is the safeguard.
@MainActor
@Observable
public final class ReceiptModel {
  public enum Phase: Equatable, Sendable {
    case loading
    case ready
    case failed(String)
  }

  /// The attach outcome for the toast and Undo.
  public struct Attached: Equatable, Sendable {
    public var transactionId: String
    public var message: String
    /// Only a receipt that made a new transaction can be undone (by voiding it).
    public var canUndo: Bool
  }

  public static let maxMerchantLength = 120

  public private(set) var phase: Phase = .loading
  public private(set) var photo: ReceiptEncoder.Encoded?
  public private(set) var isPreparingPhoto = false
  public private(set) var photoError: String?
  public private(set) var isAttaching = false
  public var attachError: String?

  public private(set) var categories: [NamedRef] = []
  /// Places that can pay (bank, card, cash, wallet).
  public private(set) var places: [AccountSummary] = []
  public var total: AmountInput
  public var merchant = ""
  public var date: LocalDate
  public var categoryId: String?
  /// "Paid with": the total follows its currency, as Add's amount does.
  public var accountId: String? {
    didSet { if accountId != oldValue { matchCurrency() } }
  }
  public private(set) var timeZone: TimeZone
  private var baseCurrency = "LKR"

  private let api: any NettAPI
  private let now: @Sendable () -> Date
  private let encode: @Sendable (Data) async -> Result<ReceiptEncoder.Encoded, ReceiptEncoderError>
  /// Bumped per photo, so a slow encode of an older pick never replaces a newer one.
  private var photoGeneration = 0

  public init(
    api: any NettAPI,
    now: @escaping @Sendable () -> Date = { Date() },
    encode: @escaping @Sendable (Data) async -> Result<ReceiptEncoder.Encoded, ReceiptEncoderError> = ReceiptModel.encodeOffMain
  ) {
    self.api = api
    self.now = now
    self.encode = encode
    timeZone = .current
    total = AmountInput(currency: "LKR")
    date = LocalDate(containing: now(), in: .current)
  }

  /// The total in the "Paid with" place's currency (the base currency with none chosen).
  private func matchCurrency() {
    total = total.moved(to: places.first { $0.id == accountId }?.currency ?? baseCurrency)
  }

  /// ImageIO work on a background thread.
  public static let encodeOffMain: @Sendable (Data) async -> Result<ReceiptEncoder.Encoded, ReceiptEncoderError> = { data in
    await Task.detached(priority: .userInitiated) {
      Result { () throws(ReceiptEncoderError) in try ReceiptEncoder.encode(data) }
    }.value
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }

  static let payingKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet]

  public func load() async {
    phase = .loading
    async let profile = try? api.me()
    do {
      let accounts = try await api.accounts()
      if let profile = await profile {
        if let zone = TimeZone(identifier: profile.timeZone) { timeZone = zone }
        baseCurrency = profile.baseCurrency
      }
      categories = PickerLists(accounts).categories
      places = accounts.accounts.filter { Self.payingKinds.contains($0.kind) && !$0.archived }
      matchCurrency()
      date = today
      phase = .ready
    } catch {
      // Cancelled: stays loading; the form loads again when it reappears.
      if let message = MoneyFeatures.message(error) { phase = .failed(message) }
    }
  }

  // MARK: - Photo

  /// Prepares a picked or taken photo; the newest pick wins.
  public func setPhoto(_ data: Data) async {
    photoGeneration += 1
    let generation = photoGeneration
    isPreparingPhoto = true
    photoError = nil
    let result = await encode(data)
    guard generation == photoGeneration else { return }
    isPreparingPhoto = false
    switch result {
    case .success(let encoded): photo = encoded
    case .failure(let error):
      photo = nil
      photoError = error.userMessage
    }
  }

  public func removePhoto() {
    photoGeneration += 1
    photo = nil
    photoError = nil
    isPreparingPhoto = false
  }

  // MARK: - Form

  /// Why it can't be attached yet; nil when it can.
  public var problem: String? {
    if photo == nil { return isPreparingPhoto ? "Preparing the photo." : "Add a photo of the receipt." }
    if total.minor <= 0 { return "Type the receipt's total so Nett can file it." }
    if trimmedMerchant.count > Self.maxMerchantLength {
      return "Keep the merchant under \(Self.maxMerchantLength) characters."
    }
    if date > today { return "The date can't be in the future." }
    return nil
  }

  public var canAttach: Bool { phase == .ready && problem == nil && !isAttaching }

  public let primaryLabel = "Attach receipt"

  private var trimmedMerchant: String { merchant.trimmingCharacters(in: .whitespacesAndNewlines) }

  /// What is sent; nil while `problem` is set.
  public func upload() -> ReceiptUpload? {
    guard problem == nil, let photo else { return nil }
    return ReceiptUpload(
      data: photo.data, mimeType: photo.mimeType, fileName: photo.fileName, accountId: accountId,
      extracted: .init(
        merchant: trimmedMerchant.isEmpty ? nil : trimmedMerchant, date: date.description, total: total.money,
        categoryId: categoryId))
  }

  // MARK: - Writing

  public func attach() async -> Attached? {
    guard canAttach, let upload = upload() else { return nil }
    isAttaching = true
    defer { isAttaching = false }
    do {
      let result = try await api.attachReceipt(upload)
      return Attached(
        transactionId: result.transactionId, message: Self.message(result, total: total.money), canUndo: result.created)
    } catch {
      attachError = MoneyFeatures.message(error)
      return nil
    }
  }

  /// Undo of a receipt that made a new transaction: voids it.
  public func undo(_ attached: Attached) async -> Bool {
    guard attached.canUndo else { return false }
    do {
      try await api.voidTransaction(id: attached.transactionId, reason: AddEntryModel.undoReason)
      return true
    } catch {
      attachError = MoneyFeatures.message(error)
      return false
    }
  }

  static func message(_ result: AttachReceiptResult, total: Money) -> String {
    if result.joined { return "Receipt attached to the \(MoneyFormatter.format(total)) payment Nett already had" }
    if result.created { return "Receipt saved as a new \(MoneyFormatter.format(total)) spend" }
    return "Receipt attached"
  }
}
