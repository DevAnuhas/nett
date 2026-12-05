import Foundation
import Testing

@testable import NettKit

/// `POST /v1/demo/session` (docs/ios/API.md "Demo"): the one call the app makes signed out. It goes
/// out with no token, is never refreshed or retried, and decodes only a magic-link token.
@Suite("API: the demo session")
struct DemoSessionAPITests {
  static let words = "The demo is not available right now. Sign in with your email instead."

  @Test("goes out as POST /v1/demo/session with no token and no body; the token is never asked for")
  func signedOut() async throws {
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(
      answering: .json(200, #"{"tokenHash":"sample-hash","type":"magiclink"}"#), tokens: tokens)
    let session = try await api.demoSession()
    #expect(session == DemoSession(tokenHash: "sample-hash", type: .magiclink))
    let request = try #require(transport.requests.first)
    #expect(transport.requests.count == 1)
    #expect(request.httpMethod == "POST")
    #expect(APITest.apiPath(request) == "/v1/demo/session")
    #expect(request.header("Authorization") == nil)
    #expect(request.header("X-Nett-Client") == apiTestClient)
    #expect(request.httpBody == nil && request.header("Content-Type") == nil)
    #expect(tokens.validCalls == 0 && tokens.refreshes == 0)
  }

  @Test("a refusal is the server's words: 409 says the demo isn't available")
  func refused() async throws {
    let (api, _) = APITest.api(
      answering: .json(409, #"{"error":{"code":"conflict","message":"\#(Self.words)"}}"#))
    await #expect(throws: APIError.conflict(Self.words)) { try await api.demoSession() }
  }

  @Test("a 401 is never answered with a refresh: nobody is signed in to refresh")
  func noRefresh() async throws {
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(
      answering: .json(401, #"{"error":{"code":"unauthorized","message":"Sign in again."}}"#), tokens: tokens)
    await #expect(throws: APIError.unauthorized) { try await api.demoSession() }
    #expect(transport.requests.count == 1)
    #expect(tokens.validCalls == 0 && tokens.refreshes == 0)
  }

  @Test("an answer that is not a magic-link token is a decoding error, never a session")
  func otherTokenType() async throws {
    let (api, _) = APITest.api(answering: .json(200, #"{"tokenHash":"sample-hash","type":"recovery"}"#))
    do {
      let session = try await api.demoSession()
      Issue.record("decoded \(session)")
    } catch let error as APIError {
      guard case .decoding = error else {
        Issue.record("\(error)")
        return
      }
    }
  }
}
