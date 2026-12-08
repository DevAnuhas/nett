import Foundation
import Testing

@testable import NettKit

/// The Swift side of the app API contract (docs/ios/ARCHITECTURE.md §4.4): for every recorded call
/// in `packages/app-api/fixtures`, the client builds exactly the recorded request and makes of the
/// recorded response what the method promises (its return type, or the right `APIError`).
@Suite("API: contract fixtures")
struct ContractTests {
  /// One call through `LiveNettAPI`, its transport answering every request with the fixture's
  /// response (so a 401 also answers the retry).
  struct Run {
    let fixture: ContractFixture
    let transport: RecordingTransport
    let tokens: ScriptedTokens
    let outcome: Result<(any Encodable & Sendable)?, any Error>
  }

  static func run(_ name: String) async throws -> Run {
    let fixture = try ContractFixture.load(name)
    let contract = try #require(ContractCases.all[name], "no Swift case for fixture \(name)")
    let reply = try fixture.reply()
    let transport = RecordingTransport(handler: { _ in reply })
    let tokens = ScriptedTokens(prefix: "contract")
    let api = APITest.api(transport, tokens: tokens)
    let outcome: Result<(any Encodable & Sendable)?, any Error>
    do {
      outcome = .success(try await contract.call(api, fixture))
    } catch {
      outcome = .failure(error)
    }
    return Run(fixture: fixture, transport: transport, tokens: tokens, outcome: outcome)
  }

  @Test("every fixture has a Swift case, and every Swift case a fixture")
  func coverage() throws {
    let indexed = Set(try ContractFixture.indexedNames())
    let files = Set(try ContractFixture.fileNames())
    let cases = Set(ContractCases.names)
    #expect(indexed == files, "index.json and the fixture files differ: \(indexed.symmetricDifference(files).sorted())")
    let uncovered = files.union(indexed).subtracting(cases).sorted()
    #expect(uncovered.isEmpty, "fixtures without a Swift case: \(uncovered)")
    let stale = cases.subtracting(files).sorted()
    #expect(stale.isEmpty, "Swift cases without a fixture: \(stale)")
    #expect(cases.count >= 66)
  }

  @Test("the client sends the recorded request", arguments: ContractCases.names)
  func request(_ name: String) async throws {
    let run = try await Self.run(name)
    let fixture = run.fixture
    let contract = try #require(ContractCases.all[name])
    let attempts = fixture.response.status == 401 ? 2 : 1
    #expect(run.transport.requests.count == attempts)
    #expect(run.tokens.refreshes == attempts - 1)
    if contract.signedOut { #expect(run.tokens.validCalls == 0, "a signed-out call asked for a token") }

    for (index, request) in run.transport.requests.enumerated() {
      if contract.differentRequest == nil {
        #expect(request.httpMethod == fixture.request.method)
      } else {
        #expect(["GET", "POST", "PATCH", "DELETE"].contains(request.httpMethod ?? ""))
      }
      #expect(APITest.apiPath(request) == fixture.request.path)
      #expect(request.url?.host() == apiTestBaseURL.host())
      // Keep the old server fixture as recorded. The new app opts into the profile extension.
      let query = fixture.request.path == "/v1/me" && fixture.request.query.isEmpty
        ? ["capability": "ai-settings-v1"]
        : fixture.request.query
      #expect(APITest.formQueryObject(request) == query)
      #expect(try APITest.body(request) == fixture.request.body)
      // Headers: the token of this attempt (a retry carries the refreshed one; a signed-out call
      // none), the client, JSON.
      #expect(request.header("Authorization") == (contract.signedOut ? nil : "Bearer contract-\(index + 1)"))
      #expect(request.header("X-Nett-Client") == apiTestClient)
      #expect(request.header("Accept") == "application/json")
      #expect(request.header("Content-Type") == (fixture.request.body == nil ? nil : "application/json"))
    }
  }

  @Test("the opted-in profile calls accept a legacy reply without offering AI controls", arguments: ["get-me", "patch-me"])
  func legacyProfileFallback(_ name: String) async throws {
    let run = try await Self.run(name)
    let profile = try #require(try run.outcome.get() as? ProfileView)
    #expect(profile.aiFields == nil)
  }

  @Test("the client makes of the recorded response what the method promises", arguments: ContractCases.names)
  func response(_ name: String) async throws {
    let run = try await Self.run(name)
    let status = run.fixture.response.status
    switch (status, run.outcome) {
    case (204, .success(let value)):
      #expect(value == nil, "a 204 call returned a value")
    case (200..<300, .success(let value)):
      #expect(value != nil, "a \(status) call returned nothing")
    case (200..<300, .failure(let error)):
      Issue.record("\(name): \(status) failed with \(error)")
    case (_, .success):
      Issue.record("\(name): \(status) succeeded")
    case (_, .failure(let error)):
      #expect(error as? APIError == (try Self.expectedError(run.fixture)))
    }
  }

  @Test(
    "error fixtures use the status §4.1 gives their code",
    arguments: ContractCases.names.filter { $0.hasPrefix("error-") })
  func errorStatus(_ name: String) throws {
    let fixture = try ContractFixture.load(name)
    let envelope = try #require(fixture.errorEnvelope, "\(name) has no error envelope")
    let statuses = [
      "invalid_input": 400, "unauthorized": 401, "permission_denied": 403, "not_found": 404,
      "method_not_allowed": 405, "conflict": 409, "ai_unavailable": 409,
      "payload_too_large": 413, "unsupported": 422,
      "rate_limited": 429, "internal": 500, "unavailable": 503,
    ]
    #expect(statuses[envelope.code] == fixture.response.status)
    #expect(!envelope.message.isEmpty)
  }

  /// The `APIError` a fixture's envelope stands for, written out here independently of
  /// `APIError(serverCode:)` so the mapping is checked, not repeated.
  static func expectedError(_ fixture: ContractFixture) throws -> APIError {
    let envelope = try #require(fixture.errorEnvelope)
    let message = envelope.message
    switch envelope.code {
    case "invalid_input": return .invalidInput(message)
    case "unauthorized": return .unauthorized
    case "permission_denied": return .permissionDenied(message)
    case "not_found": return .notFound(message)
    case "conflict":
      if let refusal = envelope.refusal {
        return .proposalRefused(ProposalConflict(rawValue: refusal), message: message)
      }
      return .conflict(message)
    case "ai_unavailable":
      let reason = try #require(envelope.reason, "AI unavailable fixture must record its reason")
      return .aiUnavailable(reason: AIUnavailableReason(rawValue: reason), message: message)
    case "payload_too_large": return .payloadTooLarge(message)
    case "unsupported": return .unsupported(message)
    case "rate_limited":
      return .rateLimited(retryAfter: fixture.response.headers?["retry-after"].flatMap { Int($0) }, message: message)
    case "unavailable": return .serviceUnavailable
    default: return .server(message)
    }
  }
}
