import Foundation
import Testing

@testable import NettKit

@Suite("Auth: email link callbacks")
struct AuthCallbackTests {
  func parse(_ string: String) -> AuthCallback? {
    URL(string: string).flatMap { AuthCallback(url: $0, signInLink: testSignInLink) }
  }

  @Test("the PKCE callback carries its code")
  func code() {
    #expect(parse("nett://auth/callback?code=8f6b0a52-0000-4000-8000-00000000c0de") == .code("8f6b0a52-0000-4000-8000-00000000c0de"))
  }

  @Test("scheme and host compare without case, as URLs do")
  func caseInsensitive() {
    #expect(parse("NETT://Auth/callback?code=abc") == .code("abc"))
    #expect(parse("HTTPS://NettLedger.COM/auth/confirm?token_hash=abc&type=email&via=app") == .tokenHash("abc", type: .email))
    #expect(parse("https://Nett-Ledger.Vercel.App/auth/confirm?token_hash=abc&type=email&via=app") == .tokenHash("abc", type: .email))
  }

  @Test(
    "the email's link opens on both hosts through the move: the new domain and the one in older emails",
    arguments: ["nettledger.com", "nett-ledger.vercel.app"])
  func tokenHash(host: String) {
    #expect(
      parse("https://\(host)/auth/confirm?token_hash=9f8e7d6c5b4a&type=email&via=app")
        == .tokenHash("9f8e7d6c5b4a", type: .email))
    #expect(
      parse("https://\(host)/auth/confirm?via=app&type=email&token_hash=9f8e7d6c5b4a")
        == .tokenHash("9f8e7d6c5b4a", type: .email), "in any order")
  }

  @Test(
    "a percent-encoded host is not the host: never a sign-in link or the app callback (review-30)",
    arguments: [
      "https://nettledger%2Ecom/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nett-ledger%2Evercel.app/auth/confirm?token_hash=abc&type=email&via=app",
      "nett://%61uth/callback?code=abc",
    ])
  func percentEncodedHost(link: String) {
    #expect(URL(string: link) != nil, "the URL parses; only its host is in question")
    #expect(parse(link) == nil)
  }

  @Test("the token hash GoTrue makes for a PKCE request (recorded shape: pkce_ + 56 hex) passes through untouched")
  func recordedTokenHash() {
    let hash = "pkce_" + String(repeating: "0a1b2c3d", count: 7)
    #expect(parse("https://nettledger.com/auth/confirm?token_hash=\(hash)&type=email&via=app") == .tokenHash(hash, type: .email))
  }

  @Test(
    "the sign-in link without via=app was asked for on the web: recognised and refused, never a token hash",
    arguments: [
      "https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=email",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=9f8e7d&type=email",
      "https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=email&via=web",
      "https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=email&via=apps",
      "https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=email&next=via%3Dapp",
    ])
  func withoutVia(url: String) {
    #expect(parse(url) == .webSignIn)
  }

  @Test(
    "a repeated or malformed via is not a link at all, like any other repeated or malformed parameter",
    arguments: ["via=app&via=app", "via=app&via=web", "via=", "via", "via=APP", "via=a%20pp", "via=app%26x"])
  func badVia(query: String) {
    #expect(parse("https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=email&\(query)") == nil)
  }

  @Test(
    "the same link for another kind of email is recognised and refused, never a token hash",
    arguments: ["recovery", "invite", "email_change", "magiclink", "signup", "reauthentication", "something_new"])
  func otherTypes(type: String) {
    #expect(parse("https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=\(type)&via=app") == .notSignIn)
    #expect(parse("https://nett-ledger.vercel.app/auth/confirm?token_hash=9f8e7d&type=\(type)&via=app") == .notSignIn)
    #expect(parse("https://nettledger.com/auth/confirm?token_hash=9f8e7d&type=\(type)") == .notSignIn, "with or without via")
  }

  @Test("only the configured type and via sign in: a build configured for magiclink via ios refuses the rest")
  func configuredTypeAndVia() throws {
    let link = try #require(SignInLink(hosts: ["nettledger.com"], path: "/auth/confirm", type: .magiclink, via: "ios"))
    func parse(_ string: String) throws -> AuthCallback? {
      AuthCallback(url: try #require(URL(string: "https://nettledger.com/auth/confirm?token_hash=abc&\(string)")), signInLink: link)
    }
    #expect(try parse("type=magiclink&via=ios") == .tokenHash("abc", type: .magiclink))
    #expect(try parse("type=email&via=ios") == .notSignIn)
    #expect(try parse("type=magiclink&via=app") == .webSignIn)
  }

  @Test("GoTrue's error redirects, in the fragment or the query, are failures")
  func failures() {
    #expect(
      parse("nett://auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired")
        == .failure(AuthCallbackFailure(code: "otp_expired")))
    #expect(parse("nett://auth/callback?error=server_error") == .failure(AuthCallbackFailure(code: nil)))
    #expect(
      parse("https://nettledger.com/auth/confirm?error=access_denied&error_code=otp_expired")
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
      "http://nettledger.com/auth/confirm?token_hash=abc&type=email&via=app",
      "http://nett-ledger.vercel.app/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nettledger.com.evil.test/auth/confirm?token_hash=abc&type=email&via=app",
      "https://www.nettledger.com/auth/confirm?token_hash=abc&type=email&via=app",
      "https://evil.test/auth/confirm?token_hash=abc&type=email&via=app",
      "https://evil.test/?next=https://nettledger.com/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nettledger.com/auth/confirm/x?token_hash=abc&type=email&via=app",
      "https://nettledger.com/auth/confirm/?token_hash=abc&type=email&via=app",
      "https://nettledger.com/auth/Confirm?token_hash=abc&type=email&via=app",
      "https://nettledger.com/auth/app/confirm?token_hash=abc&type=email&via=app",
      "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=abc&type=magiclink&via=app",
      "https://nettledger.com/auth/callback?code=abc",
      "nett://auth/callback?token_hash=abc&type=email",
      "https://nettledger.com/auth/confirm?code=abc",
      // User info and ports.
      "nett://user@auth/callback?code=abc",
      "https://nettledger.com@evil.test/auth/confirm?token_hash=abc&type=email&via=app",
      "https://user:pass@nettledger.com/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nettledger.com:8443/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nettledger.com:443/auth/confirm?token_hash=abc&type=email&via=app",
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
      "https://nettledger.com/auth/confirm?token_hash=abc",
      "https://nettledger.com/auth/confirm?type=email",
      "https://nettledger.com/auth/confirm?type=recovery",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=email&type=recovery",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=email&type=email",
      "https://nettledger.com/auth/confirm?token_hash=abc&token_hash=def&type=email",
      "https://nettledger.com/auth/confirm?token_hash=&type=email",
      "https://nettledger.com/auth/confirm?token_hash=a%20b&type=email",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=EMAIL",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=e-mail",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=\(String(repeating: "a", count: 33))",
      "https://nettledger.com/auth/confirm?token_hash=abc&type=email#access_token=stolen",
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

  @Test("custom endpoints from the config are honoured, and nothing else: no host is built in")
  func customEndpoints() throws {
    let app = try #require(URL(string: "nett-dev://auth/callback"))
    let link = try #require(SignInLink(hosts: ["staging.example.test"], path: "/sign-in/confirm", type: .email, via: "app"))
    let code = try #require(URL(string: "nett-dev://auth/callback?code=abc"))
    #expect(AuthCallback(url: code, appCallback: app, signInLink: link) == .code("abc"))
    let staging = try #require(URL(string: "https://staging.example.test/sign-in/confirm?token_hash=abc&type=email&via=app"))
    #expect(AuthCallback(url: staging, appCallback: app, signInLink: link) == .tokenHash("abc", type: .email))
    for production in [
      "nett://auth/callback?code=abc", "https://nettledger.com/auth/confirm?token_hash=abc&type=email&via=app",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=abc&type=email&via=app",
      "https://staging.example.test/auth/confirm?token_hash=abc&type=email&via=app",
    ] {
      let url = try #require(URL(string: production))
      #expect(AuthCallback(url: url, appCallback: app, signInLink: link) == nil, "\(production)")
    }
  }
}
