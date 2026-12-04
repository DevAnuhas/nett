import Foundation
import Testing

@testable import NettKit

@Suite("Networking: transports")
struct HTTPTransportTests {
  @Test(
    "URLError codes group as people experience them",
    arguments: [
      (URLError.Code.notConnectedToInternet, TransportError.offline),
      (.networkConnectionLost, .offline),
      (.cannotFindHost, .offline),
      (.dnsLookupFailed, .offline),
      (.secureConnectionFailed, .offline),
      (.timedOut, .timedOut),
      (.cancelled, .cancelled),
      (.badServerResponse, .failed(code: URLError.Code.badServerResponse.rawValue)),
    ])
  func classifiesURLErrors(code: URLError.Code, expected: TransportError) {
    #expect(TransportError.from(URLError(code)) == expected)
  }

  @Test("cancellation and foreign errors are classified, transport errors pass through")
  func classifiesOtherErrors() {
    #expect(TransportError.from(CancellationError()) == .cancelled)
    #expect(TransportError.from(TransportError.timedOut) == .timedOut)
    struct Other: Error {}
    #expect(TransportError.from(Other()) == .failed(code: URLError.Code.unknown.rawValue))
    #expect(TransportError.offline.isConnectivity)
    #expect(TransportError.timedOut.isConnectivity)
    #expect(!TransportError.cancelled.isConnectivity)
  }

  @Test("the live session keeps nothing: no cookies, no cache, no credentials, fail fast")
  func sessionConfiguration() {
    let configuration = URLSessionTransport.configuration(timeouts: .standard)
    #expect(configuration.httpCookieStorage == nil)
    #expect(configuration.httpShouldSetCookies == false)
    #expect(configuration.httpCookieAcceptPolicy == .never)
    #expect(configuration.urlCache == nil)
    #expect(configuration.urlCredentialStorage == nil)
    #expect(configuration.requestCachePolicy == .reloadIgnoringLocalCacheData)
    #expect(configuration.waitsForConnectivity == false)
    #expect(configuration.timeoutIntervalForRequest == 30)
    #expect(configuration.timeoutIntervalForResource == 300)
    let short = URLSessionTransport.configuration(timeouts: .short)
    #expect(short.timeoutIntervalForRequest == 10)
  }

  @Test("the recording transport answers in script order and records every request")
  func recordsInOrder() async throws {
    let transport = RecordingTransport([.json(200, #"{"a":1}"#), .empty(204)])
    var first = URLRequest(url: URL(string: "https://example.test/one")!)
    first.httpMethod = "POST"
    let (body, response) = try await transport.send(first)
    #expect(response.statusCode == 200)
    #expect(response.value(forHTTPHeaderField: "Content-Type") == "application/json")
    #expect(KitJSON.object(body) == ["a": 1])
    let (_, second) = try await transport.send(URLRequest(url: URL(string: "https://example.test/two")!))
    #expect(second.statusCode == 204)
    #expect(transport.requests.map { $0.url?.path } == ["/one", "/two"])
    #expect(transport.remaining == 0)
  }

  @Test("a request after the script ran out fails clearly")
  func unscripted() async {
    let transport = RecordingTransport([])
    var request = URLRequest(url: URL(string: "https://example.test/extra")!)
    request.httpMethod = "DELETE"
    await #expect(throws: RecordingTransport.Unscripted(method: "DELETE", path: "/extra")) {
      try await transport.send(request)
    }
    #expect(transport.requests.count == 1)
  }

  @Test("a scripted failure is thrown as the transport error")
  func scriptedFailure() async {
    let transport = RecordingTransport([.failure(.offline)])
    await #expect(throws: TransportError.offline) {
      try await transport.send(URLRequest(url: URL(string: "https://example.test")!))
    }
  }

  @Test("a handler answers by looking at the request")
  func handler() async throws {
    let transport = RecordingTransport { request in
      .json(request.httpMethod == "GET" ? 200 : 405)
    }
    let (_, ok) = try await transport.send(URLRequest(url: URL(string: "https://example.test")!))
    var post = URLRequest(url: URL(string: "https://example.test")!)
    post.httpMethod = "POST"
    let (_, refused) = try await transport.send(post)
    #expect(ok.statusCode == 200)
    #expect(refused.statusCode == 405)
  }

  @Test("query values are form-encoded exactly like URLSearchParams")
  func formEncoding() {
    #expect(HTTPRequestBuilder.formEncode("nett://auth/callback") == "nett%3A%2F%2Fauth%2Fcallback")
    #expect(
      HTTPRequestBuilder.formEncode("https://nett-ledger.vercel.app/auth/app/confirm")
        == "https%3A%2F%2Fnett-ledger.vercel.app%2Fauth%2Fapp%2Fconfirm")
    #expect(HTTPRequestBuilder.formEncode("a b&c=d") == "a+b%26c%3Dd")
    #expect(HTTPRequestBuilder.formEncode("safe-._*") == "safe-._*")
    #expect(HTTPRequestBuilder.formEncode("é") == "%C3%A9")
  }

  @Test("URLs join base, path and ordered query, whatever the base's trailing slash")
  func urlBuilding() {
    let base = URL(string: "https://project.supabase.test/")!
    let url = HTTPRequestBuilder.url(
      base, path: "/auth/v1/token", query: [("grant_type", "pkce"), ("x", "a b")])
    #expect(url.absoluteString == "https://project.supabase.test/auth/v1/token?grant_type=pkce&x=a+b")
    #expect(
      HTTPRequestBuilder.url(URL(string: "https://h.test")!, path: "/p").absoluteString
        == "https://h.test/p")
  }

  @Test("Retry-After is read only when it is whole seconds")
  func retryAfter() {
    func response(_ value: String?) -> HTTPURLResponse {
      HTTPURLResponse(
        url: URL(string: "https://h.test")!, statusCode: 429, httpVersion: nil,
        headerFields: value.map { ["Retry-After": $0] })!
    }
    #expect(HTTPRequestBuilder.retryAfter(response("60")) == 60)
    #expect(HTTPRequestBuilder.retryAfter(response(" 5 ")) == 5)
    #expect(HTTPRequestBuilder.retryAfter(response("-1")) == nil)
    #expect(HTTPRequestBuilder.retryAfter(response("Wed, 21 Oct 2026 07:28:00 GMT")) == nil)
    #expect(HTTPRequestBuilder.retryAfter(response(nil)) == nil)
  }
}
