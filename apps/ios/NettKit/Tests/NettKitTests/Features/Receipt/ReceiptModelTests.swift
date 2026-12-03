import Foundation
import Testing
@testable import NettKit

/// Holds one encode until the test lets it go.
private actor EncodeGate {
  private var entered: CheckedContinuation<Void, Never>?
  private var didEnter = false
  private var release: CheckedContinuation<Void, Never>?

  func enter() async {
    didEnter = true
    entered?.resume()
    entered = nil
    await withCheckedContinuation { release = $0 }
  }

  func waitUntilEntered() async {
    if didEnter { return }
    await withCheckedContinuation { entered = $0 }
  }

  func open() {
    release?.resume()
    release = nil
  }
}

@MainActor
@Suite("Receipt: the photo form")
struct ReceiptModelTests {
  nonisolated private static func encoded(_ tag: String) -> ReceiptEncoder.Encoded {
    ReceiptEncoder.Encoded(data: Data(tag.utf8), pixelWidth: 10, pixelHeight: 20)
  }

  private func loaded(
    _ api: MockNettAPI = MockNettAPI(),
    encode: @escaping @Sendable (Data) async -> Result<ReceiptEncoder.Encoded, ReceiptEncoderError> = { data in
      .success(ReceiptModelTests.encoded(String(decoding: data, as: UTF8.self)))
    }
  ) async -> ReceiptModel {
    let model = ReceiptModel(api: api, now: { SampleData.now }, encode: encode)
    await model.load()
    return model
  }

  private func type(_ text: String, into model: ReceiptModel) {
    let accepted = model.total.paste(text)
    #expect(accepted)
  }

  @Test("the form loads categories and paying places, dated today, and sends nothing")
  func load() async {
    let api = MockNettAPI()
    let model = await loaded(api)
    #expect(model.phase == .ready)
    #expect(model.date == LocalDate("2026-12-03"))
    #expect(!model.categories.isEmpty)
    #expect(model.places.allSatisfy { ReceiptModel.payingKinds.contains($0.kind) })
    #expect(model.total.currency == "LKR")
    #expect(await !api.calls.contains("attachReceipt"))
  }

  @Test("the total follows the \"Paid with\" place's currency, keeping what was typed")
  func currencyFollowsPlace() async throws {
    let api = MockNettAPI()
    let usd = try await api.createAccount(CreateAccountInput(kind: .wallet, name: "Sample USD wallet", currency: "USD"))
    let model = await loaded(api)
    type("12.50", into: model)
    model.accountId = usd.id
    #expect(model.total.money == Money(minor: 1_250, currency: "USD"))
    model.accountId = nil
    #expect(model.total.money == Money(minor: 1_250, currency: "LKR"), "back to the base currency")
  }

  @Test("the photo comes first, then the total")
  func problems() async {
    let model = await loaded()
    #expect(model.problem == "Add a photo of the receipt.")
    await model.setPhoto(Data("photo".utf8))
    #expect(model.photo == Self.encoded("photo"))
    #expect(model.problem == "Type the receipt's total so nett can file it.")
    type("1250", into: model)
    #expect(model.problem == nil && model.canAttach)
    model.date = LocalDate("2026-12-04")!
    #expect(model.problem == "The date can't be in the future.")
    model.date = LocalDate("2026-12-01")!
    model.merchant = String(repeating: "m", count: 121)
    #expect(model.problem == "Keep the merchant under 120 characters.")
    model.removePhoto()
    #expect(model.problem == "Add a photo of the receipt.")
  }

  @Test("the upload is a JPEG with what was typed")
  func upload() async throws {
    let model = await loaded()
    await model.setPhoto(Data("photo".utf8))
    type("1250", into: model)
    model.merchant = "  Sample Grocer "
    model.categoryId = SampleData.Ids.groceries
    model.accountId = SampleData.Ids.cash
    let upload = try #require(model.upload())
    #expect(upload.mimeType == "image/jpeg" && upload.fileName == "receipt.jpg")
    #expect(upload.contentBase64 == Data("photo".utf8).base64EncodedString())
    #expect(upload.accountId == SampleData.Ids.cash && upload.transactionId == nil)
    #expect(upload.extracted == .init(merchant: "Sample Grocer", date: "2026-12-03", total: Money(minor: 125_000, currency: "LKR"), categoryId: SampleData.Ids.groceries))
    model.merchant = "   "
    #expect(model.upload()?.extracted?.merchant == nil)
  }

  @Test("a receipt with no matching payment becomes a new spend, and Undo voids it")
  func createdAndUndone() async throws {
    let api = MockNettAPI()
    let model = await loaded(api)
    await model.setPhoto(Data("photo".utf8))
    type("1234.5", into: model)
    let attached = try #require(await model.attach())
    #expect(attached.message == "Receipt saved as a new Rs 1,234.50 spend")
    #expect(attached.canUndo)
    #expect(await model.undo(attached))
    #expect(try await api.transaction(id: attached.transactionId).state == .void)
  }

  @Test("a receipt that matches a payment joins it and cannot be undone")
  func joined() async throws {
    let api = MockNettAPI()
    let model = await loaded(api)
    await model.setPhoto(Data("photo".utf8))
    type("650", into: model)
    model.date = LocalDate("2026-12-02")!
    let attached = try #require(await model.attach())
    #expect(attached.message == "Receipt attached to the Rs 650.00 payment nett already had")
    #expect(!attached.canUndo)
    #expect(await model.undo(attached) == false)
    #expect(await !api.calls.contains("voidTransaction"))
    let detail = try await api.transaction(id: attached.transactionId)
    #expect(detail.merchant == "SAMPLE BAKERY" && detail.evidence.contains { $0.role == .receipt })
  }

  @Test("a photo that can't be read says so")
  func photoFails() async {
    let model = await loaded(encode: { _ in .failure(.unreadable) })
    await model.setPhoto(Data("x".utf8))
    #expect(model.photo == nil && !model.isPreparingPhoto)
    #expect(model.photoError == "That photo couldn't be read. Try another one.")
  }

  @Test("the newest photo wins over a slower earlier one")
  func newestPhotoWins() async throws {
    let gate = EncodeGate()
    let model = await loaded(encode: { data in
      let tag = String(decoding: data, as: UTF8.self)
      if tag == "slow" { await gate.enter() }
      return .success(ReceiptModelTests.encoded(tag))
    })
    let first = Task { await model.setPhoto(Data("slow".utf8)) }
    await gate.waitUntilEntered()
    await model.setPhoto(Data("fast".utf8))
    await gate.open()
    await first.value
    #expect(model.photo == Self.encoded("fast"))
    #expect(!model.isPreparingPhoto)
  }

  @Test("a failed attach says why and keeps the form")
  func attachFails() async throws {
    let api = MockNettAPI()
    let model = await loaded(api)
    await model.setPhoto(Data("photo".utf8))
    type("100", into: model)
    await api.failNext(with: .payloadTooLarge(""))
    #expect(await model.attach() == nil)
    #expect(model.attachError == "That file is too big. Files can be up to 5 MB.")
    #expect(model.canAttach && model.photo != nil)
  }

  @Test("the real encoder runs off the main thread and reports unreadable bytes")
  func realEncoder() async {
    let result = await ReceiptModel.encodeOffMain(Data("not an image".utf8))
    #expect(result == .failure(.unreadable))
  }
}
