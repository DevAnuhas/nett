import Foundation
import Testing

@testable import NettKit

/// How `LiveNettAPI` builds requests: query encoding as the server parses it, path ids, headers,
/// JSON bodies and file uploads. (Every endpoint's method and path is pinned by the contract
/// fixtures; these cover what the fixtures leave out.)
@Suite("API: requests")
struct LiveNettAPIRequestTests {
  /// Sends one call to a transport that answers `reply`; returns the request it sent.
  static func request(
    reply: RecordingTransport.Reply = .json(200, "{}"),
    _ call: (LiveNettAPI) async throws -> Void
  ) async throws -> URLRequest {
    let (api, transport) = APITest.api(answering: reply)
    try? await call(api)
    return try #require(transport.requests.first)
  }

  static let emptyPage = RecordingTransport.Reply.json(200, #"{"items":[],"nextCursor":null}"#)

  // MARK: Transaction filter

  @Test("a full TransactionFilter goes out in the server's key order, lists comma separated")
  func fullFilter() async throws {
    let filter = TransactionFilter(
      accountId: "a1", categoryId: "c1", personId: "p1", projectId: "j1", state: [.estimated, .needsReview],
      kind: [.purchase, .atmWithdrawal], from: "2026-11-01", to: "2026-11-30", search: "sample cafe",
      minAbsMinor: 150_000, limit: 20, cursor: "eyJkIjoi")
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(filter) }
    #expect(request.httpMethod == "GET")
    #expect(APITest.apiPath(request) == "/v1/transactions")
    #expect(
      request.url?.query(percentEncoded: true)
        == "accountId=a1&categoryId=c1&personId=p1&projectId=j1&state=estimated%2Cneeds_review"
        + "&kind=purchase%2Catm_withdrawal&from=2026-11-01&to=2026-11-30&search=sample+cafe"
        + "&minAbsMinor=150000&limit=20&cursor=eyJkIjoi")
    let decoded = APITest.formQuery(request)
    #expect(decoded.map(\.0) == [
      "accountId", "categoryId", "personId", "projectId", "state", "kind", "from", "to", "search", "minAbsMinor",
      "limit", "cursor",
    ])
    #expect(decoded.first { $0.0 == "state" }?.1 == "estimated,needs_review")
  }

  @Test("an empty filter sends no query at all")
  func emptyFilter() async throws {
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(TransactionFilter()) }
    #expect(request.url?.query == nil)
    #expect(request.url?.absoluteString == "https://project.supabase.test/functions/v1/app/v1/transactions")
  }

  @Test("empty lists and empty strings are left out (the server reads them as none)")
  func emptyValues() async throws {
    let filter = TransactionFilter(accountId: "", state: [], kind: [], search: "", cursor: "")
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(filter) }
    #expect(request.url?.query == nil)
  }

  @Test(
    "search and cursor survive any characters as URLSearchParams decodes them",
    arguments: ["café & bar = 100% +tax", "a+b/c=d", "#?&=+%", "  spaced  ", "Sample Cafe, Colombo 03", "日本 🍜"])
  func reservedCharacters(_ text: String) async throws {
    let filter = TransactionFilter(search: text, cursor: text)
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(filter) }
    let query = try #require(request.url?.query(percentEncoded: true))
    // Only the separators are literal: everything else in a value is encoded.
    #expect(query.split(separator: "&").count == 2)
    #expect(!query.contains("#") && !query.contains("?") && !query.contains(" "))
    #expect(APITest.formQueryObject(request) == ["search": text, "cursor": text])
  }

  @Test("a state the app does not know yet is sent as the server spelled it")
  func unknownState() async throws {
    let filter = TransactionFilter(state: [TxnState(rawValue: "held"), .confirmed])
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(filter) }
    #expect(APITest.formQueryObject(request) == ["state": "held,confirmed"])
  }

  @Test("whole numbers are plain digits, the largest safe integer included")
  func numbers() async throws {
    let filter = TransactionFilter(minAbsMinor: 9_007_199_254_740_991, limit: 200)
    let request = try await Self.request(reply: Self.emptyPage) { _ = try await $0.transactions(filter) }
    #expect(APITest.formQueryObject(request) == ["minAbsMinor": "9007199254740991", "limit": "200"])
  }

  // MARK: Spending, lists, paging

  @Test("SpendingQuery: every field, includeProjects as true", arguments: SpendingGroupBy.allCases)
  func spendingQuery(_ groupBy: SpendingGroupBy) async throws {
    let query = SpendingQuery(from: "2026-11-01", to: "2026-11-30", groupBy: groupBy, includeProjects: true)
    let request = try await Self.request { _ = try await $0.spending(query) }
    #expect(APITest.apiPath(request) == "/v1/spending")
    #expect(
      request.url?.query(percentEncoded: true)
        == "from=2026-11-01&to=2026-11-30&groupBy=\(groupBy.rawValue)&includeProjects=true")
  }

  @Test("SpendingQuery: includeProjects false is sent; nil fields are not")
  func spendingFalse() async throws {
    let request = try await Self.request { _ = try await $0.spending(SpendingQuery(includeProjects: false)) }
    #expect(APITest.formQueryObject(request) == ["includeProjects": "false"])
    let none = try await Self.request { _ = try await $0.spending(SpendingQuery()) }
    #expect(none.url?.query == nil)
  }

  @Test("home: queueLimit only when given")
  func homeQueueLimit() async throws {
    let without = try await Self.request { _ = try await $0.home(queueLimit: nil) }
    #expect(without.url?.query == nil)
    let with = try await Self.request { _ = try await $0.home(queueLimit: 3) }
    #expect(APITest.apiPath(with) == "/v1/home")
    #expect(APITest.formQueryObject(with) == ["queueLimit": "3"])
  }

  @Test("questions and imports: limit only when given")
  func limits() async throws {
    #expect(try await Self.request { _ = try await $0.reviewQueue(limit: nil) }.url?.query == nil)
    let questions = try await Self.request { _ = try await $0.reviewQueue(limit: 200) }
    #expect(APITest.apiPath(questions) == "/v1/questions")
    #expect(APITest.formQueryObject(questions) == ["limit": "200"])
    #expect(try await Self.request { _ = try await $0.imports(limit: nil) }.url?.query == nil)
    let imports = try await Self.request { _ = try await $0.imports(limit: 100) }
    #expect(APITest.apiPath(imports) == "/v1/imports")
    #expect(APITest.formQueryObject(imports) == ["limit": "100"])
  }

  @Test(
    "audit pages back with before = the last entry's id",
    arguments: [
      (nil, nil, [:]), (20, nil, ["limit": "20"]), (nil, 7, ["before": "7"]),
      (50, 4321, ["limit": "50", "before": "4321"]),
    ] as [(Int?, Int64?, [String: String])])
  func auditPaging(limit: Int?, before: Int64?, expected: [String: String]) async throws {
    let request = try await Self.request(reply: .json(200, #"{"entries":[]}"#)) {
      _ = try await $0.audit(limit: limit, before: before)
    }
    #expect(APITest.apiPath(request) == "/v1/audit")
    #expect(APITest.formQueryObject(request) == expected)
  }

  // MARK: Paths

  @Test("ids go in the path percent-encoded: no id can reach another route or a dot segment")
  func pathEncoding() async throws {
    let slash = try await Self.request { _ = try await $0.transaction(id: "a/b?c d#e") }
    #expect(APITest.apiPath(slash) == "/v1/transactions/a%2Fb%3Fc%20d%23e")
    #expect(slash.url?.query == nil)
    let dots = try await Self.request { _ = try await $0.account(id: "..") }
    #expect(APITest.apiPath(dots) == "/v1/accounts/%2E%2E")
    let upper = try await Self.request { _ = try await $0.importResult(id: "9E4C3DAA-F0BF-4E9C-B43D-7DC3946D9FC0") }
    #expect(APITest.apiPath(upper) == "/v1/imports/9E4C3DAA-F0BF-4E9C-B43D-7DC3946D9FC0")
  }

  /// Every method that puts an id in the path, called with an empty id.
  static let emptyIDCalls: [(String, @Sendable (LiveNettAPI) async throws -> Void)] = [
    ("account", { _ = try await $0.account(id: "") }),
    ("updateAccount", { _ = try await $0.updateAccount(id: "", UpdateAccountInput(name: "x")) }),
    ("archiveAccount", { try await $0.archiveAccount(id: "") }),
    ("addAlias", { try await $0.addAlias(accountId: "", AccountAliasInput(kind: .cardLast4, value: "1234")) }),
    ("transaction", { _ = try await $0.transaction(id: "") }),
    ("editTransaction", { _ = try await $0.editTransaction(id: "", EditTransactionInput(description: "x")) }),
    ("voidTransaction", { try await $0.voidTransaction(id: "", reason: "Twice") }),
    ("answerQuestion", { _ = try await $0.answerQuestion(id: "", .option(id: "a")) }),
    ("dismissQuestion", { try await $0.dismissQuestion(id: "") }),
    ("undoRule", { _ = try await $0.undoRule(id: "") }),
    ("importResult", { _ = try await $0.importResult(id: "") }),
    ("revokeDevice", { try await $0.revokeDevice(id: "") }),
    ("unregisterPushToken", { try await $0.unregisterPushToken("") }),
    ("revokeAgentToken", { try await $0.revokeAgentToken(id: "") }),
    ("revokeOAuthGrant", { try await $0.revokeOAuthGrant(id: "") }),
  ]

  @Test(
    "an empty id is not found, and nothing is sent (it would name another endpoint)",
    arguments: emptyIDCalls.map(\.0))
  func emptyID(_ method: String) async throws {
    let call = try #require(Self.emptyIDCalls.first { $0.0 == method }?.1)
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(answering: .json(200, "{}"), tokens: tokens)
    await APITest.expectError(.notFound("Not found.")) { try await call(api) }
    #expect(transport.requests.isEmpty)
    #expect(tokens.validCalls == 0)
  }

  @Test("a base URL with a trailing slash gives no double slash")
  func trailingSlashBase() async throws {
    let transport = RecordingTransport(handler: { _ in .json(200, #"{"rules":[]}"#) })
    let api = LiveNettAPI(
      baseURL: URL(string: "https://project.supabase.test/functions/v1/app/")!, transport: transport,
      tokens: ScriptedTokens(), client: apiTestClient)
    _ = try await api.rules()
    #expect(transport.requests.first?.url?.absoluteString == "https://project.supabase.test/functions/v1/app/v1/rules")
  }

  // MARK: Headers

  @Test("GET: bearer token, client, Accept JSON; no body and no Content-Type")
  func getHeaders() async throws {
    let request = try await Self.request { _ = try await $0.me() }
    #expect(request.httpMethod == "GET")
    #expect(request.header("Authorization") == "Bearer access-1")
    #expect(request.header("X-Nett-Client") == "ios/1.0 (7)")
    #expect(request.header("Accept") == "application/json")
    #expect(request.header("Content-Type") == nil)
    #expect(request.httpBody == nil)
  }

  @Test("POST with a body: Content-Type JSON")
  func postHeaders() async throws {
    let request = try await Self.request {
      _ = try await $0.recordCashCount(RecordCashCountInput(countedMinor: 450_000))
    }
    #expect(request.httpMethod == "POST")
    #expect(request.header("Content-Type") == "application/json")
    #expect(request.header("Authorization") == "Bearer access-1")
    #expect(String(decoding: try #require(request.httpBody), as: UTF8.self) == #"{"countedMinor":450000}"#)
  }

  @Test(
    "calls without a body send none and no Content-Type",
    arguments: ["archive", "dismiss", "undo", "revokeDevice", "revokeAgentToken", "revokeGrant", "unregisterPush"])
  func bodyless(_ call: String) async throws {
    let request = try await Self.request(reply: .empty(204)) { api in
      switch call {
      case "archive": try await api.archiveAccount(id: "a1")
      case "dismiss": try await api.dismissQuestion(id: "q1")
      case "undo": _ = try await api.undoRule(id: "r1")
      case "revokeDevice": try await api.revokeDevice(id: "d1")
      case "revokeAgentToken": try await api.revokeAgentToken(id: "t1")
      case "revokeGrant": try await api.revokeOAuthGrant(id: "g1")
      default: try await api.unregisterPushToken("5a5a")
      }
    }
    #expect(request.httpBody == nil)
    #expect(request.header("Content-Type") == nil)
    #expect(request.header("Authorization") == "Bearer access-1")
  }

  // MARK: Bodies

  @Test("PATCH /v1/me: a nil field is left out, .null clears")
  func profilePatch() async throws {
    let clear = try await Self.request { _ = try await $0.updateMe(ProfilePatch(displayName: .null)) }
    #expect(clear.httpMethod == "PATCH")
    #expect(try APITest.body(clear) == .object(["displayName": .null]))
    let set = try await Self.request {
      _ = try await $0.updateMe(ProfilePatch(displayName: .value("Sample"), cashCheckWeekday: 6))
    }
    #expect(try APITest.body(set) == .object(["displayName": .string("Sample"), "cashCheckWeekday": .integer(6)]))
  }

  @Test("PATCH /v1/transactions/:id: the id is in the path only; null clears the note")
  func editBody() async throws {
    let request = try await Self.request {
      _ = try await $0.editTransaction(id: "t1", EditTransactionInput(projectId: .null, note: .null))
    }
    #expect(APITest.apiPath(request) == "/v1/transactions/t1")
    #expect(try APITest.body(request) == .object(["projectId": .null, "note": .null]))
  }

  @Test("void, device and alias bodies are exactly what the server reads")
  func smallBodies() async throws {
    let void = try await Self.request(reply: .empty(204)) {
      try await $0.voidTransaction(id: "t1", reason: "Entered twice")
    }
    #expect(APITest.apiPath(void) == "/v1/transactions/t1/void")
    #expect(String(decoding: try #require(void.httpBody), as: UTF8.self) == #"{"reason":"Entered twice"}"#)
    let device = try await Self.request { _ = try await $0.createDevice(name: "iPhone 14 Pro") }
    #expect(String(decoding: try #require(device.httpBody), as: UTF8.self) == #"{"name":"iPhone 14 Pro"}"#)
    let alias = try await Self.request(reply: .empty(204)) {
      try await $0.addAlias(accountId: "a1", AccountAliasInput(kind: .accountSuffix, value: "0042"))
    }
    #expect(APITest.apiPath(alias) == "/v1/accounts/a1/aliases")
    #expect(try APITest.body(alias) == .object(["kind": .string("account_suffix"), "value": .string("0042")]))
  }

  @Test("an agent token without an expiry leaves expiresInDays out (never expires)")
  func agentTokenBody() async throws {
    let request = try await Self.request {
      _ = try await $0.createAgentToken(CreateAgentTokenInput(name: "Sample agent", scope: .readWrite))
    }
    #expect(try APITest.body(request) == .object(["name": .string("Sample agent"), "scope": .string("read_write")]))
  }

  // MARK: Uploads

  /// Deterministic bytes that exercise every base64 character.
  static func sampleBytes(_ count: Int) -> Data {
    Data((0..<count).map { UInt8(truncatingIfNeeded: $0 &* 31 &+ 7) })
  }

  @Test("a statement goes up as standard base64 in JSON; nil fields are left out")
  func statementUpload() async throws {
    let bytes = Self.sampleBytes(100_003)
    let upload = StatementUpload(fileName: "combank-nov.csv", data: bytes)
    let request = try await Self.request { _ = try await $0.importStatement(upload) }
    #expect(request.httpMethod == "POST")
    #expect(APITest.apiPath(request) == "/v1/imports")
    #expect(request.header("Content-Type") == "application/json")
    guard case .object(let body)? = try APITest.body(request) else {
      Issue.record("no JSON object body")
      return
    }
    #expect(Set(body.keys) == ["fileName", "contentBase64"])
    let base64 = try #require(body["contentBase64"]?.stringValue)
    #expect(base64.count % 4 == 0)
    #expect(!base64.contains("\n") && !base64.contains("\r") && !base64.contains("-") && !base64.contains("_"))
    #expect(Data(base64Encoded: base64) == bytes)
  }

  @Test("a statement with a mime type and an account hint sends both")
  func statementHints() async throws {
    let upload = StatementUpload(
      fileName: "sampath.xlsx", data: Self.sampleBytes(10), mimeType: "text/csv", accountId: "a1")
    let request = try await Self.request { _ = try await $0.importStatement(upload) }
    guard case .object(let body)? = try APITest.body(request) else {
      Issue.record("no JSON object body")
      return
    }
    #expect(body["mimeType"] == .string("text/csv"))
    #expect(body["accountId"] == .string("a1"))
  }

  @Test("a receipt goes up with what the owner typed; Money is minor + currency only")
  func receiptUpload() async throws {
    let extracted = ReceiptUpload.Extracted(
      merchant: "SAMPLE BAKERY", date: "2026-11-30", total: Money(minor: 64_000, currency: "LKR"),
      items: [.init(label: "Bread", amount: Money(minor: 24_000, currency: "LKR"))])
    let upload = ReceiptUpload(data: Self.sampleBytes(2_000), mimeType: "image/jpeg", extracted: extracted)
    let request = try await Self.request { _ = try await $0.attachReceipt(upload) }
    #expect(APITest.apiPath(request) == "/v1/receipts")
    let expected = try APITest.json(
      """
      { "mimeType": "image/jpeg", "contentBase64": "\(Self.sampleBytes(2_000).base64EncodedString())",
        "extracted": { "merchant": "SAMPLE BAKERY", "date": "2026-11-30",
          "total": { "minor": 64000, "currency": "LKR" },
          "items": [ { "label": "Bread", "amount": { "minor": 24000, "currency": "LKR" } } ] } }
      """)
    #expect(try APITest.body(request) == expected)
  }

  @Test("a file over the server's limit is refused before anything is sent")
  func oversizedUploads() async throws {
    let tooBig = String(repeating: "A", count: LiveNettAPI.maxBase64Characters + 4)
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(answering: .json(200, "{}"), tokens: tokens)
    let tooLarge = APIError.payloadTooLarge("The file is too large (at most 5 MB).")
    await APITest.expectError(tooLarge) {
      try await api.importStatement(StatementUpload(fileName: "big.csv", contentBase64: tooBig))
    }
    await APITest.expectError(tooLarge) {
      try await api.attachReceipt(ReceiptUpload(mimeType: "image/jpeg", contentBase64: tooBig))
    }
    #expect(transport.requests.isEmpty)
    #expect(tokens.validCalls == 0)
  }

  @Test("a file exactly at the limit (5,250,000 bytes) is sent")
  func uploadAtLimit() async throws {
    #expect(LiveNettAPI.maxBase64Characters == StatementUpload.maxFileBytes / 3 * 4)
    let atLimit = String(repeating: "A", count: LiveNettAPI.maxBase64Characters)
    let request = try await Self.request {
      _ = try await $0.importStatement(StatementUpload(fileName: "big.csv", contentBase64: atLimit))
    }
    #expect(APITest.apiPath(request) == "/v1/imports")
  }

  // MARK: Delete account

  @Test("Delete account waits up to 2 minutes of silence for its answer; other calls keep the transport's")
  func deleteAccountTimeout() async throws {
    let reply = RecordingTransport.Reply.json(200, #"{"status":"deleted","filesLeft":false}"#)
    let delete = try await Self.request(reply: reply) {
      _ = try await $0.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
    }
    #expect(delete.httpMethod == "POST" && APITest.apiPath(delete) == "/v1/account/delete")
    #expect(String(decoding: try #require(delete.httpBody), as: UTF8.self) == #"{"confirmation":"delete my account"}"#)
    #expect(delete.timeoutInterval == 120)
    #expect(LiveNettAPI.deleteAccountTimeout > 70, "above the server's worst case (docs/ios/API.md)")
    let list = try await Self.request { _ = try await $0.accountDeletion() }
    #expect(list.httpMethod == "GET" && APITest.apiPath(list) == "/v1/account/deletion")
    let untouched = try URLRequest(url: #require(URL(string: "https://nett.example"))).timeoutInterval
    #expect(list.timeoutInterval == untouched, "the session's 30 s applies")
  }

  @Test("each deletion answer decodes with its words; an unknown status or missing words is a decoding error")
  func deleteAccountAnswers() async throws {
    let words = DeleteAccountWords(title: "Sample heading", message: "Sample sentences.")
    let answers: [(String, DeleteAccountAnswer)] = [
      (#"{"status":"deleted","filesLeft":true}"#, .deleted(filesLeft: true)),
      (
        #"{"status":"stopped","stoppedAt":"files","title":"Sample heading","message":"Sample sentences."}"#,
        .stopped(at: .files, words: words)
      ),
      (
        #"{"status":"stopped","stoppedAt":"account","title":"Sample heading","message":"Sample sentences."}"#,
        .stopped(at: .account, words: words)
      ),
      (#"{"status":"unconfirmed","title":"Sample heading","message":"Sample sentences."}"#, .unconfirmed(words: words)),
    ]
    for (body, expected) in answers {
      let (api, _) = APITest.api(answering: .json(200, body))
      #expect(try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account")) == expected)
    }
    let unreadable = [
      #"{"status":"paused"}"#, #"{"status":"deleted"}"#,
      #"{"status":"stopped","stoppedAt":"auth_log","title":"t","message":"m"}"#,
      #"{"status":"stopped","stoppedAt":"files"}"#, #"{"status":"unconfirmed","title":"t"}"#,
    ]
    for body in unreadable {
      let (api, _) = APITest.api(answering: .json(200, body))
      do {
        let answer = try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
        Issue.record("\(body) decoded as \(answer)")
      } catch let unconfirmed as DeleteAccountUnconfirmed {
        // An answer this build cannot read: "couldn't confirm", with the decoding error as the cause.
        switch unconfirmed.cause {
        case .decoding: break
        default: Issue.record("\(body): \(unconfirmed.cause)")
        }
      } catch {
        Issue.record("\(body): \(error)")
      }
    }
  }

  @Test("Delete account: a 4xx is the server's refusal; any 5xx, no answer or an unreadable one is unconfirmed")
  func deleteAccountFailures() async throws {
    let input = DeleteAccountInput(confirmation: "delete my account")
    let unconfirmed: [RecordingTransport.Reply] = [
      .json(500, #"{"error":{"code":"internal","message":"Something went wrong."}}"#),
      .json(503, #"{"error":{"code":"unavailable","message":"Try again."}}"#),
      .response(status: 546, body: Data("WORKER_LIMIT".utf8), headers: [:]),
      .response(status: 504, body: Data(), headers: [:]),
      .response(status: 502, body: Data("Bad gateway".utf8), headers: [:]),
      .failure(.offline),
      .failure(.timedOut),
      .json(200, #"{"status":"paused"}"#),
    ]
    for reply in unconfirmed {
      let (api, _) = APITest.api(answering: reply)
      await #expect(throws: DeleteAccountUnconfirmed.self, "\(reply)") { try await api.deleteAccount(input) }
    }
    let refusals: [(RecordingTransport.Reply, APIError)] = [
      (
        .json(400, #"{"error":{"code":"invalid_input","message":"Type delete my account to confirm."}}"#),
        .invalidInput("Type delete my account to confirm.")
      ),
      (
        .json(403, #"{"error":{"code":"permission_denied","message":"The demo workspace cannot be deleted"}}"#),
        .permissionDenied("The demo workspace cannot be deleted")
      ),
      (
        .json(409, #"{"error":{"code":"conflict","message":"Deleting your account isn't available right now."}}"#),
        .conflict("Deleting your account isn't available right now.")
      ),
      (.json(401, #"{"error":{"code":"unauthorized","message":"Your session has ended."}}"#), .unauthorized),
    ]
    for (reply, expected) in refusals {
      let (api, _) = APITest.api(answering: reply)
      await #expect(throws: expected) { try await api.deleteAccount(input) }
    }
  }

  @Test("a deletion answer encodes back to the server's shape")
  func deleteAccountAnswerShape() throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    func text(_ answer: DeleteAccountAnswer) throws -> String { String(decoding: try encoder.encode(answer), as: UTF8.self) }
    #expect(try text(.deleted(filesLeft: false)) == #"{"filesLeft":false,"status":"deleted"}"#)
    let words = DeleteAccountWords(title: "T", message: "M.")
    #expect(try text(.stopped(at: .account, words: words)) == #"{"message":"M.","status":"stopped","stoppedAt":"account","title":"T"}"#)
    #expect(try text(.unconfirmed(words: words)) == #"{"message":"M.","status":"unconfirmed","title":"T"}"#)
  }
}
