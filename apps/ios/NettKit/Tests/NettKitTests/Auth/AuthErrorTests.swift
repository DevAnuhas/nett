import Foundation
import Testing

@testable import NettKit

@Suite("Auth: GoTrue error mapping and wording")
struct AuthErrorTests {
  /// One row: what GoTrue answered, during which call, and what the app makes of it.
  struct Row: Sendable, CustomTestStringConvertible {
    let status: Int
    let body: String
    let operation: AuthOperation
    let expected: AuthError
    var retryAfter: Int? = nil

    var testDescription: String { "\(operation) \(status) \(body.prefix(60)) → \(expected)" }
  }

  static let table: [Row] = [
    // Sending the email (apps/web/src/lib/auth/limits.ts, GoTrue 2024-01-01 bodies).
    Row(status: 429, body: #"{"code":"over_email_send_rate_limit","message":"For security purposes, you can only request this after 37 seconds."}"#, operation: .sendEmail, expected: .emailResendWait(seconds: 37)),
    Row(status: 429, body: #"{"code":"over_email_send_rate_limit","message":"For security purposes, you can only request this after 1 second."}"#, operation: .sendEmail, expected: .emailResendWait(seconds: 1)),
    Row(status: 429, body: #"{"code":"over_email_send_rate_limit","message":"email rate limit exceeded"}"#, operation: .sendEmail, expected: .hourlyEmailLimit),
    Row(status: 429, body: #"{"code":"over_request_rate_limit","message":"Request rate limit reached"}"#, operation: .sendEmail, expected: .tooManyRequests(retryAfter: 10)),
    Row(status: 429, body: #"{"code":"over_request_rate_limit"}"#, operation: .sendEmail, expected: .tooManyRequests(retryAfter: 3), retryAfter: 3),
    Row(status: 429, body: "not json", operation: .sendEmail, expected: .hourlyEmailLimit),
    Row(status: 400, body: #"{"code":"email_address_invalid","message":"Email address is invalid"}"#, operation: .sendEmail, expected: .invalidEmail),
    Row(status: 400, body: #"{"code":"validation_failed","message":"Unable to validate email address"}"#, operation: .sendEmail, expected: .invalidEmail),
    Row(status: 422, body: #"{"code":"signup_disabled","message":"Signups not allowed"}"#, operation: .sendEmail, expected: .emailNotAllowed),
    Row(status: 422, body: #"{"code":"otp_disabled"}"#, operation: .sendEmail, expected: .emailNotAllowed),
    Row(status: 400, body: #"{"code":"email_provider_disabled"}"#, operation: .sendEmail, expected: .emailNotAllowed),
    Row(status: 400, body: #"{"code":"something_new"}"#, operation: .sendEmail, expected: .emailNotSent),
    // Legacy bodies: numeric `code`, string `error_code`, `msg`.
    Row(status: 429, body: #"{"code":429,"error_code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 12 seconds."}"#, operation: .sendEmail, expected: .emailResendWait(seconds: 12)),
    // Finishing the link.
    Row(status: 403, body: #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#, operation: .completeEmailLink, expected: .linkExpired),
    Row(status: 404, body: #"{"code":"flow_state_not_found"}"#, operation: .completeEmailLink, expected: .linkExpired),
    Row(status: 400, body: #"{"code":"flow_state_expired"}"#, operation: .completeEmailLink, expected: .linkExpired),
    Row(status: 400, body: #"{"code":"bad_code_verifier"}"#, operation: .completeEmailLink, expected: .linkExpired),
    Row(status: 429, body: #"{"code":"over_request_rate_limit"}"#, operation: .completeEmailLink, expected: .tooManyRequests(retryAfter: 10)),
    Row(status: 502, body: "", operation: .completeEmailLink, expected: .server(status: 502, code: nil)),
    // Checking a typed code (the web's verifyFailureOf): wrong, expired and used look the same.
    Row(status: 403, body: #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#, operation: .verifyCode, expected: .codeRejected),
    Row(status: 403, body: "{}", operation: .verifyCode, expected: .codeRejected),
    Row(status: 400, body: #"{"code":"otp_expired"}"#, operation: .verifyCode, expected: .codeRejected),
    Row(status: 429, body: #"{"code":"over_request_rate_limit","message":"Request rate limit reached"}"#, operation: .verifyCode, expected: .tooManyRequests(retryAfter: 10)),
    Row(status: 429, body: "{}", operation: .verifyCode, expected: .tooManyRequests(retryAfter: 4), retryAfter: 4),
    Row(status: 400, body: #"{"code":"validation_failed"}"#, operation: .verifyCode, expected: .server(status: 400, code: "validation_failed")),
    Row(status: 422, body: #"{"code":"email_address_not_authorized"}"#, operation: .verifyCode, expected: .server(status: 422, code: "email_address_not_authorized")),
    Row(status: 500, body: #"{"code":"unexpected_failure"}"#, operation: .verifyCode, expected: .server(status: 500, code: "unexpected_failure")),
    // Refresh: 400/401 sign out, the rest keeps the session.
    Row(status: 400, body: #"{"code":"refresh_token_not_found"}"#, operation: .refresh, expected: .sessionExpired),
    Row(status: 400, body: #"{"error":"invalid_grant","error_description":"Invalid Refresh Token: Already Used"}"#, operation: .refresh, expected: .sessionExpired),
    Row(status: 401, body: "{}", operation: .refresh, expected: .sessionExpired),
    Row(status: 403, body: #"{"code":"session_not_found"}"#, operation: .refresh, expected: .server(status: 403, code: "session_not_found")),
    Row(status: 429, body: "{}", operation: .refresh, expected: .tooManyRequests(retryAfter: 10)),
    Row(status: 503, body: "{}", operation: .refresh, expected: .server(status: 503, code: nil)),
    // Passkeys.
    Row(status: 400, body: #"{"code":"webauthn_challenge_expired"}"#, operation: .passkeySignIn, expected: .passkeyChallengeExpired),
    Row(status: 400, body: #"{"code":"invalid_credentials"}"#, operation: .passkeySignIn, expected: .noPasskey),
    Row(status: 404, body: "{}", operation: .passkeySignIn, expected: .noPasskey),
    Row(status: 429, body: "{}", operation: .passkeySignIn, expected: .tooManyRequests(retryAfter: 10)),
    Row(status: 400, body: #"{"code":"webauthn_challenge_expired"}"#, operation: .passkeyRegistration, expected: .passkeyChallengeExpired),
    Row(status: 401, body: #"{"code":"bad_jwt"}"#, operation: .passkeyRegistration, expected: .unauthorized),
    Row(status: 422, body: #"{"code":"validation_failed"}"#, operation: .passkeyRegistration, expected: .passkeyNotAdded),
    // Signed-in account calls.
    Row(status: 401, body: #"{"code":"bad_jwt"}"#, operation: .account, expected: .unauthorized),
    Row(status: 404, body: "{}", operation: .account, expected: .server(status: 404, code: nil)),
    Row(status: 500, body: #"{"code":"unexpected_failure"}"#, operation: .account, expected: .server(status: 500, code: "unexpected_failure")),
  ]

  @Test("every GoTrue refusal maps to the right error for its call", arguments: table)
  func mapping(row: Row) {
    let failure = GoTrueFailure(status: row.status, body: Data(row.body.utf8), retryAfter: row.retryAfter)
    #expect(AuthError(failure, during: row.operation) == row.expected)
  }

  @Test("error bodies are read like auth-js: string code, else error_code, else OAuth error")
  func bodyReading() {
    let modern = GoTrueFailure(status: 400, body: Data(#"{"code":"otp_expired","message":"m"}"#.utf8))
    #expect(modern.code == "otp_expired")
    #expect(modern.message == "m")
    let legacy = GoTrueFailure(status: 400, body: Data(#"{"code":400,"error_code":"otp_expired","msg":"old"}"#.utf8))
    #expect(legacy.code == "otp_expired")
    #expect(legacy.message == "old")
    let oauth = GoTrueFailure(status: 400, body: Data(#"{"error":"invalid_grant","error_description":"d"}"#.utf8))
    #expect(oauth.code == "invalid_grant")
    #expect(oauth.message == "d")
    let garbage = GoTrueFailure(status: 502, body: Data("<html>".utf8))
    #expect(garbage.code == nil)
    #expect(garbage.message == nil)
  }

  @Test("the per-address wait is counted in real seconds, as on the web")
  func resendWording() {
    #expect(
      AuthError.emailResendWait(seconds: 42).message
        == "A sign-in link was sent to this address a moment ago. Use it, or ask for another in 42 seconds.")
    #expect(AuthError.resendWaitMessage(seconds: 1).hasSuffix("in 1 second."))
    #expect(AuthError.resendWaitMessage(seconds: 0) == "You can ask for a new link now.")
  }

  @Test("limits and failures are said in plain words, without codes")
  func wording() {
    #expect(
      AuthError.hourlyEmailLimit.message
        == "Nett can only send a few sign-in emails an hour right now. Try again within the hour, or use a passkey.")
    #expect(AuthError.tooManyRequests(retryAfter: 10).message == "Too many tries from here just now. Try again in 10 seconds.")
    #expect(AuthError.tooManyRequestsMessage(seconds: 0) == "You can try again now.")
    #expect(AuthError.linkExpired.message == "That sign-in link has expired or was already used. Ask for a new link.")
    #expect(AuthError.linkFromAnotherDevice.message == "Open the link on the iPhone that asked for it.")
    #expect(AuthError.noPasskey.message == "No passkey worked for Nett. Sign in with an email link, then add a passkey.")
    #expect(AuthError.passkeyChallengeExpired.message == "That took too long. Try the passkey again.")
    #expect(AuthError.offline.message == "No connection. Check you're online and try again.")
    #expect(AuthError.invalidEmail.message == "Enter an email address, like you@example.com.")
  }

  @Test("refused links say why and what to do next, in words true before and after the cutover")
  func linkWording() {
    #expect(
      AuthError.linkNotForSignIn.message
        == "That link isn't for signing in, so Nett can't use it here. To sign in, ask for a new link.")
    #expect(
      AuthError.linkForWeb.message
        == "That sign-in link is for the web, so Nett can't use it here. To sign in here, ask for a new link.")
    #expect(AuthError.alreadySignedIn.message == "You're already signed in. To use another account, sign out first.")
  }

  @Test("a refused code is worded from when this iPhone sent it (the web's codeRejectedMessage)")
  func codeRejectedWording() {
    let sent = Date(timeIntervalSince1970: 1_796_000_000)
    #expect(
      AuthError.codeRejectedMessage(sentAt: sent, now: sent.addingTimeInterval(14 * 60))
        == "That code is not right. Check the latest email from Nett and try again.")
    #expect(
      AuthError.codeRejectedMessage(sentAt: sent, now: sent.addingTimeInterval(15 * 60))
        == "That code is not right. Check the latest email from Nett and try again.", "15 minutes is still in time")
    #expect(
      AuthError.codeRejectedMessage(sentAt: sent, now: sent.addingTimeInterval(15 * 60 + 1))
        == "That code has expired. Send the link again for a new code.")
    #expect(
      AuthError.codeRejectedMessage(sentAt: nil, now: sent)
        == "That code did not work. It may be mistyped or more than 15 minutes old: check it, or send the link again for a new code.")
    #expect(AuthError.codeRejected.message == AuthError.codeRejectedMessage(sentAt: nil, now: sent))
    #expect(AuthError.codeTriesMessage(seconds: 9) == "Too many tries. Try again in 9 seconds.")
    #expect(AuthError.codeTriesMessage(seconds: 1) == "Too many tries. Try again in 1 second.")
    #expect(AuthError.codeTriesMessage(seconds: 0) == "You can try the code again now.")
  }

  @Test("cancelling a passkey sheet or a request stays quiet")
  func quiet() {
    #expect(AuthError.passkeyCancelled.message == nil)
    #expect(AuthError.cancelled.message == nil)
  }

  /// Every error that can reach a screen without a code having been typed.
  static let linkErrors: [AuthError] = [
    .invalidEmail, .emailResendWait(seconds: 5), .hourlyEmailLimit, .tooManyRequests(retryAfter: 5),
    .emailNotAllowed, .emailNotSent, .linkExpired, .linkFromAnotherDevice, .alreadySignedIn, .linkNotForSignIn,
    .linkForWeb, .noPasskey, .passkeyChallengeExpired, .passkeyAlreadyAdded, .passkeyUnavailable, .passkeyNotAdded,
    .invalidName, .sessionExpired, .unauthorized, .signedOut, .storageFailed, .offline,
    .server(status: 500, code: "x"), .invalidResponse,
  ]

  @Test("one wording, no mode: nothing but a typed code's answer mentions a code (today's email has none)")
  func noCodeWording() {
    for error in Self.linkErrors {
      let message = error.message ?? ""
      #expect(!message.isEmpty, "\(error) has no words")
      // "passcode" (the iPhone's) is fine; "code" as a word would promise an email code.
      #expect(message.lowercased().firstMatch(of: /\bcodes?\b/) == nil, "\(error)")
    }
    // The code's own answers are only ever shown under the code field, after one was typed.
    #expect(AuthError.incompleteCode.message == "Enter the 6-digit code from the email.")
    #expect(AuthError.codeRejected.message?.contains("code") == true)
  }

  @Test(
    "passkey sheet errors: cancel and AutoFill stay quiet, the rest say what happened",
    arguments: [
      (1001, false, AuthError.passkeyCancelled), (1005, false, .passkeyCancelled),
      (1004, false, .noPasskey), (1000, false, .noPasskey), (1003, false, .noPasskey),
      (1001, true, .passkeyCancelled), (1006, true, .passkeyAlreadyAdded),
      (1010, true, .passkeyUnavailable), (1004, true, .passkeyNotAdded),
    ])
  func authorizationErrors(code: Int, registering: Bool, expected: AuthError) {
    #expect(AuthError(authorizationErrorCode: code, registering: registering) == expected)
  }

  @Test("transport failures: offline-ish is offline, cancelled stays quiet")
  func transport() {
    #expect(AuthError(TransportError.offline) == .offline)
    #expect(AuthError(TransportError.timedOut) == .offline)
    #expect(AuthError(TransportError.failed(code: -1)) == .offline)
    #expect(AuthError(TransportError.cancelled) == .cancelled)
  }
}
