import Foundation
import Testing

@testable import NettKit

@Suite("Auth: email link callbacks")
struct AuthCallbackTests {
  func parse(_ string: String) -> AuthCallback? {
    URL(string: string).flatMap { AuthCallback(url: $0) }
  }

  @Test("the PKCE callback carries its code")
  func code() {
    #expect(parse("nett://auth/callback?code=8f6b0a52-0000-4000-8000-00000000c0de") == .code("8f6b0a52-0000-4000-8000-00000000c0de"))
  }

  @Test("scheme and host compare without case, as URLs do")
  func caseInsensitive() {
    #expect(parse("NETT://Auth/callback?code=abc") == .code("abc"))
    #expect(parse("HTTPS://Nett-Ledger.Vercel.App/auth/app/confirm?token_hash=abc&type=magiclink") == .tokenHash("abc", type: .magiclink))
  }

  @Test("the universal link carries the token hash and its type", arguments: EmailLinkType.allCases)
  func tokenHash(type: EmailLinkType) {
    #expect(
      parse("https://nett-ledger.vercel.app/auth/app/confirm?token_hash=pkce_9f8e7d&type=\(type.rawValue)")
        == .tokenHash("pkce_9f8e7d", type: type))
  }

  @Test("GoTrue's error redirects, in the fragment or the query, are failures")
  func failures() {
    #expect(
      parse("nett://auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired")
        == .failure(AuthCallbackFailure(code: "otp_expired")))
    #expect(parse("nett://auth/callback?error=server_error") == .failure(AuthCallbackFailure(code: nil)))
    #expect(
      parse("https://nett-ledger.vercel.app/auth/app/confirm?error=access_denied&error_code=otp_expired")
        == .failure(AuthCallbackFailure(code: "otp_expired")))
    #expect(AuthCallbackFailure(code: "otp_expired").error == .linkExpired)
    #expect(AuthCallbackFailure(code: "over_request_rate_limit").error == .tooManyRequests(retryAfter: 10))
  }

  @Test("an error next to a code wins: never sign in from a URL that reports a failure")
  func errorWins() {
    #expect(parse("nett://auth/callback?code=abc#error=access_denied") == .failure(AuthCallbackFailure(code: nil)))
    #expect(parse("nett://auth/callback?code=abc&error_code=otp_expired") == .failure(AuthCallbackFailure(code: "otp_expired")))
  }

  @Test("an error code that is not a plain identifier is dropped, never echoed")
  func hostileErrorCode() {
    #expect(parse("nett://auth/callback#error=x&error_code=%3Cscript%3E") == .failure(AuthCallbackFailure(code: nil)))
    #expect(parse("nett://auth/callback#error=x&error_code=\(String(repeating: "a", count: 65))") == .failure(AuthCallbackFailure(code: nil)))
  }

  @Test(
    "anything that is not exactly a callback is refused",
    arguments: [
      // Wrong scheme, host, path.
      "nettx://auth/callback?code=abc",
      "nett://auth.evil/callback?code=abc",
      "nett://evil/callback?code=abc",
      "nett://auth/callback/?code=abc",
      "nett://auth/callbacks?code=abc",
      "nett://auth/callback/../callback?code=abc",
      "nett://auth/Callback?code=abc",
      "nett://auth/open/questions?code=abc",
      "nett://open/questions?q=1",
      "nett:auth/callback?code=abc",
      "http://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://nett-ledger.vercel.app.evil.test/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://evil.test/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://evil.test/?next=https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://nett-ledger.vercel.app/auth/app/confirm/x?token_hash=abc&type=magiclink",
      "https://nett-ledger.vercel.app/auth/callback?code=abc",
      "nett://auth/callback?token_hash=abc&type=magiclink",
      "https://nett-ledger.vercel.app/auth/app/confirm?code=abc",
      // User info and ports.
      "nett://user@auth/callback?code=abc",
      "https://nett-ledger.vercel.app@evil.test/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://user:pass@nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=magiclink",
      "https://nett-ledger.vercel.app:8443/auth/app/confirm?token_hash=abc&type=magiclink",
      "nett://auth:1/callback?code=abc",
      // Missing, empty, repeated or odd values.
      "nett://auth/callback",
      "nett://auth/callback?code=",
      "nett://auth/callback?code",
      "nett://auth/callback?code=a&code=b",
      "nett://auth/callback?code=a%20b",
      "nett://auth/callback?code=a/b",
      "nett://auth/callback?code=%E2%80%8Babc",
      "nett://auth/callback?code=abc%",
      "nett://auth/callback?code=abc#access_token=stolen",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=recovery",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=invite",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=email_change",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=magiclink&type=signup",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&token_hash=def&type=magiclink",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=&type=magiclink",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=MAGICLINK",
    ])
  func refuses(url: String) {
    #expect(parse(url) == nil)
  }

  @Test("absurdly long URLs and tokens are refused")
  func lengths() {
    #expect(parse("nett://auth/callback?code=\(String(repeating: "a", count: 512))") == .code(String(repeating: "a", count: 512)))
    #expect(parse("nett://auth/callback?code=\(String(repeating: "a", count: 513))") == nil)
    #expect(parse("nett://auth/callback?code=abc&pad=\(String(repeating: "a", count: 4100))") == nil)
  }

  @Test("other parameters next to the code are ignored")
  func extraParameters() {
    #expect(parse("nett://auth/callback?code=abc&utm=x") == .code("abc"))
  }

  @Test("custom endpoints from the config are honoured")
  func customEndpoints() throws {
    let app = try #require(URL(string: "nett-dev://auth/callback"))
    let web = try #require(URL(string: "https://staging.example.test/auth/app/confirm"))
    let url = try #require(URL(string: "nett-dev://auth/callback?code=abc"))
    #expect(AuthCallback(url: url, appCallback: app, webConfirm: web) == .code("abc"))
    let production = try #require(URL(string: "nett://auth/callback?code=abc"))
    #expect(AuthCallback(url: production, appCallback: app, webConfirm: web) == nil)
  }
}
