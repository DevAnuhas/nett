import Foundation
import Testing

@testable import NettKit

/// Every GoTrue request as it leaves the phone: method, URL, query, headers, body. Shapes checked
/// against auth-js 2.120 (GoTrueClient.js signInWithOtp, exchangeCodeForSession, verifyOtp,
/// _refreshAccessToken, admin.signOut, the passkey methods; lib/fetch.js _request) and GoTrue
/// v2.199's /otp and /verify (internal/api/otp.go, verify.go: `email` + `token` or `token_hash`).
@Suite("Auth: GoTrue requests")
struct GoTrueClientTests {
  let clock = TestClock()

  func client(_ replies: [RecordingTransport.Reply]) -> (GoTrueClient, RecordingTransport) {
    let transport = RecordingTransport(replies)
    return (GoTrueClient(config: testConfig, transport: transport, now: clock.now), transport)
  }

  /// Headers every request carries; `bearer` on signed-in calls only.
  func expectCommonHeaders(_ request: URLRequest, bearer: String? = nil) {
    #expect(request.header("apikey") == "sb_publishable_test")
    #expect(request.header("Content-Type") == "application/json;charset=UTF-8")
    #expect(request.header("Accept") == "application/json")
    #expect(request.header("X-Supabase-Api-Version") == "2024-01-01")
    #expect(request.header("Authorization") == bearer.map { "Bearer \($0)" })
    #expect(request.header("Cookie") == nil)
  }

  @Test("verify a code: POST /verify { type: \"email\", email, token } → session")
  func verifyCode() async throws {
    let (client, transport) = client([.json(200, GoTrueSamples.session())])
    let session = try await client.verifyEmailCode(email: " person@example.com ", code: "000000")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    expectCommonHeaders(request)
    #expect(KitJSON.object(request.httpBody) == ["type": "email", "email": "person@example.com", "token": "000000"])
    #expect(session.accessToken == "access-1")
    #expect(session.email == "person@example.com")
  }

  @Test(
    "a code that is not six ASCII digits never leaves the phone",
    arguments: ["", "00000", "0000000", "00000a", "000 000", "٠٠٠٠٠٠"])
  func incompleteCode(code: String) async {
    let (client, transport) = client([])
    await #expect(throws: AuthError.incompleteCode) {
      try await client.verifyEmailCode(email: "person@example.com", code: code)
    }
    #expect(transport.requests.isEmpty)
  }

  @Test(
    "the one sign-in email: POST /otp?redirect_to=nett://auth/callback { email, create_user, S256 challenge }")
  func signInEmail() async throws {
    // GoTrue v2.199 answers 200 {} (recorded on the local stack, docs/ios/EMAIL-SIGN-IN-PROOF.md).
    let (client, transport) = client([.json(200, "{}")])
    let pair = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
    let sent = try await client.requestSignInEmail(email: "  person@example.com ", pkce: pair)
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(
      request.url?.absoluteString
        == "https://project.supabase.test/auth/v1/otp?redirect_to=nett%3A%2F%2Fauth%2Fcallback")
    let url = try #require(request.url)
    let query = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
    #expect(
      query == [URLQueryItem(name: "redirect_to", value: "nett://auth/callback")],
      "exactly this string: the branded template adds via=app only for it")
    expectCommonHeaders(request)
    #expect(
      KitJSON.object(request.httpBody)
        == [
          "email": "person@example.com", "create_user": true,
          "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          "code_challenge_method": "s256",
        ])
    #expect(sent == EmailSignInRequest(email: "person@example.com", pkce: pair))
  }

  @Test("the sign-in email without a pair makes a fresh one, returns it, and still has the same shape")
  func signInEmailFreshPair() async throws {
    let (client, transport) = client([.json(200, "{}")])
    let sent = try await client.requestSignInEmail(email: "person@example.com")
    let request = try #require(transport.requests.first)
    #expect(request.url?.query() == "redirect_to=nett%3A%2F%2Fauth%2Fcallback")
    let body = try #require(KitJSON.object(request.httpBody))
    #expect(body["code_challenge"] as? String == sent.pkce.challenge)
    #expect(body["code_challenge_method"] as? String == "s256")
    #expect(Set(body.allKeys.compactMap { $0 as? String }) == ["email", "create_user", "code_challenge", "code_challenge_method"])
  }

  @Test("an address that is not one is refused before any request", arguments: ["", "  ", "person", "a@b", "a b@c.d", "@example.com"])
  func invalidEmail(email: String) async {
    let (client, transport) = client([])
    await #expect(throws: AuthError.invalidEmail) { try await client.requestSignInEmail(email: email) }
    await #expect(throws: AuthError.invalidEmail) { try await client.verifyEmailCode(email: email, code: "000000") }
    #expect(transport.requests.isEmpty)
  }

  @Test("exchange code: POST /token?grant_type=pkce { auth_code, code_verifier } → session")
  func exchangeCode() async throws {
    let (client, transport) = client([.json(200, GoTrueSamples.session())])
    let session = try await client.exchangeCode("8f6b0a52-0000-4000-8000-00000000c0de", verifier: "verifier-1")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/token?grant_type=pkce")
    expectCommonHeaders(request)
    #expect(
      KitJSON.object(request.httpBody)
        == ["auth_code": "8f6b0a52-0000-4000-8000-00000000c0de", "code_verifier": "verifier-1"])
    #expect(session.accessToken == "access-1")
    #expect(session.expiresAt == clock.unixSeconds + 3600)
  }

  @Test("verify a link's token hash: POST /verify { type: \"email\", token_hash } → session")
  func verifyTokenHash() async throws {
    let (client, transport) = client([.json(200, GoTrueSamples.session())])
    let session = try await client.verifyTokenHash("0a1b2c3d4e5f", type: .email)
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    expectCommonHeaders(request)
    #expect(KitJSON.object(request.httpBody) == ["type": "email", "token_hash": "0a1b2c3d4e5f"])
    #expect(session.email == "person@example.com")
  }

  @Test("refresh: POST /token?grant_type=refresh_token { refresh_token }")
  func refresh() async throws {
    let (client, transport) = client([.json(200, GoTrueSamples.session(access: "access-2", refresh: "refresh-2"))])
    let session = try await client.refresh("refresh-1")
    let request = try #require(transport.requests.first)
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/token?grant_type=refresh_token")
    expectCommonHeaders(request)
    #expect(KitJSON.object(request.httpBody) == ["refresh_token": "refresh-1"])
    #expect(session.refreshToken == "refresh-2")
  }

  @Test("sign out: POST /logout?scope=local with the bearer, no body")
  func signOut() async throws {
    let (client, transport) = client([.empty(204)])
    try await client.signOut(accessToken: "access-1")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/logout?scope=local")
    expectCommonHeaders(request, bearer: "access-1")
    #expect(request.httpBody == nil)
  }

  @Test("sign out treats a session the server no longer knows as signed out", arguments: [401, 403, 404])
  func signOutGone(status: Int) async throws {
    let (client, _) = client([.json(status, #"{"code":"session_not_found","message":"gone"}"#)])
    try await client.signOut(accessToken: "access-1")
  }

  @Test("sign out reports a server failure")
  func signOutFailure() async {
    let (client, _) = client([.json(500, "{}")])
    await #expect(throws: AuthError.server(status: 500, code: nil)) {
      try await client.signOut(accessToken: "access-1")
    }
  }

  @Test("passkey sign-in options: POST /passkeys/authentication/options {} without a bearer")
  func authenticationOptions() async throws {
    let body = String(decoding: try KitRepo.fixture("auth/passkey-authentication-options.json"), as: UTF8.self)
    let (client, transport) = client([.json(200, body)])
    let challenge = try await client.authenticationOptions()
    let request = try #require(transport.requests.first)
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/passkeys/authentication/options")
    expectCommonHeaders(request)
    #expect(KitJSON.object(request.httpBody) == [:])
    #expect(challenge.challengeId == "7d3f0c2a-1b4e-4c6d-9a8b-000000000001")
    #expect(challenge.options.challenge == Data(0..<32))
  }

  @Test(
    "passkey options name an allowed relying party, any case; any other host, or none, is refused (review-30 L3)",
    arguments: [
      ("nett-ledger.vercel.app", true), ("Nett-Ledger.Vercel.App", true), ("nettledger.com", true),
      ("evil.example", false), ("vercel.app", false), ("nett-ledger.vercel.app.evil.example", false),
    ])
  func relyingPartyAllowlist(rpId: String, allowed: Bool) async throws {
    let fixture = String(decoding: try KitRepo.fixture("auth/passkey-authentication-options.json"), as: UTF8.self)
    let signIn = fixture.replacingOccurrences(of: #""rpId": "nett-ledger.vercel.app""#, with: #""rpId": "\#(rpId)""#)
    #expect(signIn != fixture || rpId == "nett-ledger.vercel.app")
    let registration = String(
      decoding: try KitRepo.fixture("auth/passkey-registration-options.json"), as: UTF8.self
    ).replacingOccurrences(of: #""id": "nett-ledger.vercel.app""#, with: #""id": "\#(rpId)""#)
    let (client, _) = client([.json(200, signIn), .json(200, registration)])
    if allowed {
      _ = try await client.authenticationOptions()
      _ = try await client.registrationOptions(accessToken: "access-1")
    } else {
      await #expect(throws: AuthError.invalidResponse) { try await client.authenticationOptions() }
      await #expect(throws: AuthError.invalidResponse) { try await client.registrationOptions(accessToken: "access-1") }
    }
  }

  @Test("passkey sign-in verify: { challenge_id, credential } in WebAuthn JSON → session")
  func verifyAuthentication() async throws {
    let (client, transport) = client([.json(200, GoTrueSamples.session())])
    let assertion = PasskeyAssertion(
      credentialId: Data([0xFF, 0xEE, 0xDD]), clientDataJSON: Data("{}".utf8),
      authenticatorData: Data([1, 2, 3]), signature: Data([4, 5]), userHandle: Data([6]))
    let session = try await client.verifyAuthentication(challengeId: "challenge-1", credential: assertion)
    let request = try #require(transport.requests.first)
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/passkeys/authentication/verify")
    expectCommonHeaders(request)
    let expected: NSDictionary = [
      "challenge_id": "challenge-1",
      "credential": [
        "id": "_-7d", "rawId": "_-7d", "type": "public-key",
        "response": [
          "clientDataJSON": "e30", "authenticatorData": "AQID", "signature": "BAU", "userHandle": "Bg",
        ],
        "clientExtensionResults": [String: String](), "authenticatorAttachment": "platform",
      ],
    ]
    #expect(KitJSON.object(request.httpBody) == expected)
    #expect(session.userId == GoTrueSamples.userId)
  }

  @Test("add a passkey: options and verify carry the bearer")
  func registration() async throws {
    let options = String(decoding: try KitRepo.fixture("auth/passkey-registration-options.json"), as: UTF8.self)
    let created = #"{"id":"5a8e2f10-3c4d-4e5f-8a9b-000000000003","created_at":"2026-12-04T09:00:00Z"}"#
    let (client, transport) = client([.json(200, options), .json(200, created)])
    let challenge = try await client.registrationOptions(accessToken: "access-1")
    let registration = PasskeyRegistration(
      credentialId: Data([1, 2, 3]), clientDataJSON: Data("{}".utf8), attestationObject: Data([9]))
    let info = try await client.verifyRegistration(
      challengeId: challenge.challengeId, credential: registration, accessToken: "access-1")
    let requests = transport.requests
    #expect(requests.map { $0.url?.path } == ["/auth/v1/passkeys/registration/options", "/auth/v1/passkeys/registration/verify"])
    for request in requests {
      #expect(request.httpMethod == "POST")
      expectCommonHeaders(request, bearer: "access-1")
    }
    #expect(KitJSON.object(requests[0].httpBody) == [:])
    let expected: NSDictionary = [
      "challenge_id": "7d3f0c2a-1b4e-4c6d-9a8b-000000000002",
      "credential": [
        "id": "AQID", "rawId": "AQID", "type": "public-key",
        "response": ["clientDataJSON": "e30", "attestationObject": "CQ"],
        "clientExtensionResults": [String: String](), "authenticatorAttachment": "platform",
      ],
    ]
    #expect(KitJSON.object(requests[1].httpBody) == expected)
    #expect(info == PasskeyInfo(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000003", friendlyName: nil, createdAt: "2026-12-04T09:00:00Z", lastUsedAt: nil))
  }

  @Test("list passkeys: GET /passkeys with the bearer")
  func listPasskeys() async throws {
    let list = String(decoding: try KitRepo.fixture("auth/passkeys-list.json"), as: UTF8.self)
    let (client, transport) = client([.json(200, list)])
    let passkeys = try await client.listPasskeys(accessToken: "access-1")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "GET")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/passkeys")
    expectCommonHeaders(request, bearer: "access-1")
    #expect(request.httpBody == nil)
    #expect(passkeys.map(\.friendlyName) == ["iPhone", nil])
    #expect(passkeys.first?.lastUsedAt == "2026-12-01T08:30:00Z")
  }

  @Test("rename a passkey: PATCH /passkeys/:id { friendly_name } trimmed, id lower-cased")
  func renamePasskey() async throws {
    let (client, transport) = client([
      .json(200, #"{"id":"5a8e2f10-3c4d-4e5f-8a9b-000000000001","friendly_name":"Work phone","created_at":"2026-11-20T10:00:00Z"}"#)
    ])
    let info = try await client.renamePasskey(
      id: "5A8E2F10-3C4D-4E5F-8A9B-000000000001", friendlyName: "  Work phone ", accessToken: "access-1")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "PATCH")
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/passkeys/5a8e2f10-3c4d-4e5f-8a9b-000000000001")
    expectCommonHeaders(request, bearer: "access-1")
    #expect(KitJSON.object(request.httpBody) == ["friendly_name": "Work phone"])
    #expect(info.friendlyName == "Work phone")
  }

  @Test("a passkey name must be 1 to 120 characters", arguments: ["", "   ", String(repeating: "x", count: 121)])
  func renameRefusesBadNames(name: String) async {
    let (client, transport) = client([])
    await #expect(throws: AuthError.invalidName) {
      try await client.renamePasskey(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000001", friendlyName: name, accessToken: "a")
    }
    #expect(transport.requests.isEmpty)
  }

  @Test("a passkey name's length is counted as GoTrue counts it: code points, not characters (review-28)")
  func renameCountsCodePoints() async throws {
    // "කා" is one character on screen but two code points; GoTrue refuses over 120 code points.
    let tooLong = String(repeating: "කා", count: 61)  // 61 characters, 122 code points
    let (refused, refusedTransport) = client([])
    await #expect(throws: AuthError.invalidName) {
      try await refused.renamePasskey(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000001", friendlyName: tooLong, accessToken: "a")
    }
    #expect(refusedTransport.requests.isEmpty)
    let fits = String(repeating: "කා", count: 60)  // 120 code points: allowed
    let (accepted, acceptedTransport) = client([.json(200, #"{"id":"5a8e2f10-3c4d-4e5f-8a9b-000000000001","friendly_name":"x","created_at":"2026-12-01T00:00:00Z"}"#)])
    _ = try? await accepted.renamePasskey(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000001", friendlyName: fits, accessToken: "a")
    #expect(acceptedTransport.requests.count == 1)
  }

  @Test("delete a passkey: DELETE /passkeys/:id with the bearer, no body")
  func deletePasskey() async throws {
    let (client, transport) = client([.empty(204)])
    try await client.deletePasskey(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000001", accessToken: "access-1")
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "DELETE")
    #expect(request.url?.path == "/auth/v1/passkeys/5a8e2f10-3c4d-4e5f-8a9b-000000000001")
    expectCommonHeaders(request, bearer: "access-1")
    #expect(request.httpBody == nil)
  }

  @Test("a passkey id that is not a UUID never reaches a URL", arguments: ["../../admin/users", "x?y=1", "", "5a8e2f10"])
  func hostilePasskeyIds(id: String) async {
    let (client, transport) = client([])
    await #expect(throws: AuthError.invalidResponse) {
      try await client.deletePasskey(id: id, accessToken: "access-1")
    }
    #expect(transport.requests.isEmpty)
  }

  @Test("offline and cancelled requests become auth errors")
  func transportFailures() async {
    let (offline, _) = client([.failure(.timedOut)])
    await #expect(throws: AuthError.offline) { try await offline.refresh("r") }
    let (cancelled, _) = client([.failure(.cancelled)])
    await #expect(throws: AuthError.cancelled) { try await cancelled.authenticationOptions() }
  }

  @Test("a 200 that is not a session is an invalid response")
  func notASession() async {
    let (client, _) = client([.json(200, #"{"user":null,"session":null}"#)])
    await #expect(throws: AuthError.invalidResponse) { try await client.exchangeCode("c", verifier: "v") }
  }

  @Test("refusals map through the table for their operation")
  func refusalsMapped() async {
    let (send, _) = client([
      .json(429, #"{"code":"over_email_send_rate_limit","message":"For security purposes, you can only request this after 42 seconds."}"#)
    ])
    await #expect(throws: AuthError.emailResendWait(seconds: 42)) {
      try await send.requestSignInEmail(email: "person@example.com")
    }
    let (exchange, _) = client([.json(404, #"{"code":"flow_state_not_found","message":"invalid flow state"}"#)])
    await #expect(throws: AuthError.linkExpired) { try await exchange.exchangeCode("c", verifier: "v") }
    let (refresh, _) = client([.json(400, #"{"code":"refresh_token_not_found","message":"Invalid Refresh Token"}"#)])
    await #expect(throws: AuthError.sessionExpired) { try await refresh.refresh("r") }
    let (limited, _) = client([.json(429, #"{"code":"over_request_rate_limit"}"#, headers: ["Retry-After": "7"])])
    await #expect(throws: AuthError.tooManyRequests(retryAfter: 7)) { try await limited.verifyTokenHash("h", type: .email) }
    let (wrong, _) = client([.json(403, #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#)])
    await #expect(throws: AuthError.codeRejected) {
      try await wrong.verifyEmailCode(email: "person@example.com", code: "000000")
    }
    let (expiredLink, _) = client([.json(403, #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#)])
    await #expect(throws: AuthError.linkExpired) { try await expiredLink.verifyTokenHash("h", type: .email) }
    let (tries, _) = client([.json(429, #"{"code":"over_request_rate_limit"}"#, headers: ["Retry-After": "12"])])
    await #expect(throws: AuthError.tooManyRequests(retryAfter: 12)) {
      try await tries.verifyEmailCode(email: "person@example.com", code: "000000")
    }
  }
}
