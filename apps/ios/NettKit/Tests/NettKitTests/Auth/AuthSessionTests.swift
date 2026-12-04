import Foundation
import Testing

@testable import NettKit

@Suite("Auth: sessions")
struct AuthSessionTests {
  let now = Date(timeIntervalSince1970: 1_796_000_000)

  @Test("GoTrue's session JSON decodes, expires_at taken as given")
  func decodesFixture() throws {
    let session = try AuthSession(goTrueJSON: try KitRepo.fixture("auth/session.json"), now: now)
    #expect(
      session
        == AuthSession(
          accessToken: "synthetic-access-token", refreshToken: "synthetic-refresh-token",
          expiresAt: 1_796_003_600, userId: "00000000-0000-4000-8000-000000000001",
          email: "person@example.com"))
  }

  @Test("without expires_at, expiry is now + expires_in")
  func expiresIn() throws {
    let session = try AuthSession(goTrueJSON: Data(GoTrueSamples.session(expiresIn: 900).utf8), now: now)
    #expect(session.expiresAt == 1_796_000_900)
  }

  @Test("a user without an email (or an empty one) has none")
  func noEmail() throws {
    let none = try AuthSession(goTrueJSON: Data(GoTrueSamples.session(email: nil).utf8), now: now)
    #expect(none.email == nil)
    let empty = try AuthSession(goTrueJSON: Data(GoTrueSamples.session(email: "").utf8), now: now)
    #expect(empty.email == nil)
  }

  @Test(
    "anything short of a full session is an invalid response",
    arguments: [
      #"{}"#,
      #"{"access_token":"a","refresh_token":"r","expires_in":3600}"#,
      #"{"access_token":"a","refresh_token":"r","expires_in":3600,"user":{"id":""}}"#,
      #"{"access_token":"","refresh_token":"r","expires_in":3600,"user":{"id":"u"}}"#,
      #"{"access_token":"a","refresh_token":"","expires_in":3600,"user":{"id":"u"}}"#,
      #"{"access_token":"a","refresh_token":"r","user":{"id":"u"}}"#,
      #"{"access_token":"a","refresh_token":"r","expires_in":0,"user":{"id":"u"}}"#,
      #"{"access_token":1,"refresh_token":"r","expires_in":3600,"user":{"id":"u"}}"#,
      "not json",
    ])
  func incomplete(body: String) {
    #expect(throws: AuthError.invalidResponse) {
      try AuthSession(goTrueJSON: Data(body.utf8), now: now)
    }
  }

  @Test("stored as camelCase JSON and read back unchanged")
  func storedShape() throws {
    let session = AuthSession(accessToken: "a", refreshToken: "r", expiresAt: 10, userId: "u", email: "e@example.com")
    let data = try JSONEncoder().encode(session)
    #expect(
      KitJSON.object(data)
        == ["accessToken": "a", "refreshToken": "r", "expiresAt": 10, "userId": "u", "email": "e@example.com"])
    #expect(try JSONDecoder().decode(AuthSession.self, from: data) == session)
  }

  @Test("refresh is due when fewer than the margin's seconds remain")
  func refreshBoundary() {
    let session = AuthSession(accessToken: "a", refreshToken: "r", expiresAt: 1_796_000_060, userId: "u", email: nil)
    #expect(session.secondsRemaining(at: now) == 60)
    #expect(!session.needsRefresh(at: now, margin: 60))
    #expect(session.needsRefresh(at: now.addingTimeInterval(1), margin: 60))
    #expect(session.secondsRemaining(at: now.addingTimeInterval(61)) == -1)
  }

  @Test("tokens never appear in a description")
  func redacted() {
    let session = AuthSession(accessToken: "secret-access", refreshToken: "secret-refresh", expiresAt: 1, userId: "u", email: nil)
    for text in [String(describing: session), String(reflecting: session), "\(session)"] {
      #expect(!text.contains("secret"))
    }
  }
}
