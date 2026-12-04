import Foundation
import Testing
@testable import NettKit

@Suite("Request bodies and API errors")
struct RequestModelTests {
  @Test("AddTransactionInput sends the contract's keys and leaves unset ones out")
  func addTransaction() throws {
    let input = AddTransactionInput(
      amount: Money(minor: 85_000, currency: "LKR"), direction: .in, description: "Refund from Ama",
      accountId: "a3", personId: "p1",
      split: Split(categoryId: "c1", shares: [PersonShare(personId: "p1", weight: 1)], myWeight: 1))
    let object = try ModelFixture.encodedObject(input)
    #expect(object["direction"] as? String == "in")
    #expect(object["amount"] as? NSDictionary == ["minor": 85_000, "currency": "LKR"])
    #expect(object.keys.sorted() == ["accountId", "amount", "description", "direction", "personId", "split"])
    #expect(try ModelFixture.roundTrip(input) == input)
  }

  @Test("CreateAccountInput carries aliases with the contract's kinds")
  func createAccount() throws {
    let input = CreateAccountInput(
      kind: .creditCard, name: "ComBank credit", currency: "LKR", bankCode: "combank",
      aliases: [AccountAliasInput(kind: .cardLast4, value: "1234")], startingBalanceMinor: -4_567_800)
    let object = try ModelFixture.encodedObject(input)
    #expect(object["kind"] as? String == "credit_card")
    #expect(object["aliases"] as? NSArray == [["kind": "card_last4", "value": "1234"]])
    #expect(object["startingBalanceMinor"] as? Int == -4_567_800)
    #expect(try ModelFixture.encodedObject(UpdateAccountInput(isSpendable: false)) as NSDictionary == ["isSpendable": false])
  }

  @Test("other inputs: settle, cash count, push token, agent token, device, void")
  func smallInputs() throws {
    let settle = SettlePersonInput(personId: "p1", amount: Money(minor: 200_000, currency: "LKR"), direction: .theyPaidMe, accountId: "a1")
    #expect(try ModelFixture.encodedObject(settle)["direction"] as? String == "they_paid_me")
    #expect(try ModelFixture.encodedObject(RecordCashCountInput(countedMinor: 450_000)) as NSDictionary == ["countedMinor": 450_000])
    let push = PushTokenInput(token: String(repeating: "ab", count: 32), environment: .development, deviceId: "d1")
    #expect(try ModelFixture.encodedObject(push)["environment"] as? String == "development")
    let agent = CreateAgentTokenInput(name: "Laptop agent", scope: .readWrite)
    #expect(try ModelFixture.encodedObject(agent) as NSDictionary == ["name": "Laptop agent", "scope": "read_write"])
    #expect(try ModelFixture.encodedObject(CreateDeviceInput(name: "iPhone 14 Pro")) as NSDictionary == ["name": "iPhone 14 Pro"])
    #expect(try ModelFixture.encodedObject(VoidTransactionInput(reason: "Duplicate")) as NSDictionary == ["reason": "Duplicate"])
    #expect(try ModelFixture.encodedObject(SpendingQuery(groupBy: .merchant)) as NSDictionary == ["groupBy": "merchant"])
  }

  @Test("StatementUpload base64-encodes the file and knows its size limit")
  func statementUpload() throws {
    let bytes = Data("Account Number,Currency\n\"8000000001\",\"LKR\"\n".utf8)
    let upload = StatementUpload(fileName: "combank-nov.csv", data: bytes, accountId: "a1")
    #expect(upload.contentBase64 == bytes.base64EncodedString())
    #expect(upload.byteCount == bytes.count && upload.isWithinLimit)
    #expect(try ModelFixture.encodedObject(upload).keys.sorted() == ["accountId", "contentBase64", "fileName"])
    let big = StatementUpload(fileName: "big.csv", data: Data(count: StatementUpload.maxFileBytes + 1))
    #expect(!big.isWithinLimit)
    #expect(!StatementUpload(fileName: "x.csv", contentBase64: "not base64!").isWithinLimit)
  }

  @Test("ReceiptUpload carries the typed-in receipt fields")
  func receiptUpload() throws {
    let upload = ReceiptUpload(
      data: Data([0xFF, 0xD8, 0xFF]), mimeType: "image/jpeg", transactionId: "t1",
      extracted: .init(merchant: "SAMPLE STORE", total: Money(minor: 125_050, currency: "LKR"), items: [.init(label: "Bread")]))
    let object = try ModelFixture.encodedObject(upload)
    #expect(object["contentBase64"] as? String == "/9j/")
    #expect(object.keys.sorted() == ["contentBase64", "extracted", "mimeType", "transactionId"])
    let extracted = try #require(object["extracted"] as? [String: Any])
    #expect(extracted["items"] as? NSArray == [["label": "Bread"]])
    #expect(upload.byteCount == 3)
  }

  @Test(
    "server error codes map to APIError",
    arguments: [
      ("unauthorized", APIError.unauthorized), ("not_found", .notFound("m")), ("invalid_input", .invalidInput("m")),
      ("permission_denied", .permissionDenied("m")), ("conflict", .conflict("m")), ("unsupported", .unsupported("m")),
      ("payload_too_large", .payloadTooLarge("m")), ("rate_limited", .rateLimited(retryAfter: 30, message: "m")),
      ("internal", .server("m")), ("method_not_allowed", .server("m")), ("brand_new_code", .server("m")),
    ])
  func errorMapping(code: String, expected: APIError) {
    #expect(APIError(serverCode: code, message: "m", retryAfter: 30) == expected)
  }

  @Test("user messages prefer the server's words and fall back to plain ones")
  func userMessages() {
    #expect(APIError.invalidInput("Name is required").userMessage == "Name is required")
    #expect(APIError.invalidInput("  ").userMessage == "Something in that isn't right. Check it and try again.")
    #expect(APIError.server("relation \"x\" does not exist").userMessage.contains("Nett's side"))
    #expect(APIError.decoding("keyNotFound").userMessage.contains("Update the app"))
    #expect(APIError.offline.userMessage.contains("offline"))
    #expect(APIError.unauthorized.userMessage.contains("Sign in"))
    let all: [APIError] = [
      .unauthorized, .notFound(""), .invalidInput(""), .permissionDenied(""), .conflict(""), .unsupported(""),
      .payloadTooLarge(""), .rateLimited(retryAfter: nil), .server(""), .offline, .decoding(""),
    ]
    #expect(all.allSatisfy { !$0.userMessage.isEmpty && $0.userMessage.hasSuffix(".") })
  }

  @Test("rate-limit messages say how long to wait in words")
  func rateLimitMessages() {
    #expect(APIError.rateLimited(retryAfter: nil).userMessage.hasSuffix("in a minute."))
    #expect(APIError.rateLimited(retryAfter: 1).userMessage.hasSuffix("in 1 second."))
    #expect(APIError.rateLimited(retryAfter: 45).userMessage.hasSuffix("in 45 seconds."))
    #expect(APIError.rateLimited(retryAfter: 60).userMessage.hasSuffix("in 1 minute."))
    #expect(APIError.rateLimited(retryAfter: 61).userMessage.hasSuffix("in 2 minutes."))
    #expect(APIError.rateLimited(retryAfter: 0).userMessage.hasSuffix("in a minute."))
  }

  @Test("only transient failures are retryable")
  func retryable() {
    #expect(APIError.offline.isRetryable && APIError.server("").isRetryable && APIError.rateLimited(retryAfter: 5).isRetryable)
    #expect(!APIError.unauthorized.isRetryable && !APIError.invalidInput("").isRetryable && !APIError.decoding("").isRetryable)
  }
}
