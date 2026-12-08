import Foundation

// Sending a call: a token from the provider, the transport, and one refresh-and-retry on 401.

extension LiveNettAPI {
  /// Sends `endpoint` and decodes the 2xx body as `T`.
  func send<T: Decodable>(_ endpoint: Endpoint, as type: T.Type = T.self) async throws -> T {
    try Self.decode(T.self, from: try await perform(endpoint))
  }

  /// Sends a call that answers 204. Any 2xx is success; a body, if one comes, is ignored.
  func sendExpectingNoContent(_ endpoint: Endpoint) async throws {
    _ = try await perform(endpoint)
  }

  /// The body of the 2xx answer to `endpoint`.
  ///
  /// A 401 means the server refused the token before doing anything (auth is checked before the
  /// rate limit and the use-case), so the call is safe to repeat: the session is refreshed once
  /// and the same request sent again with the new token. A second 401 is `.unauthorized`. No other
  /// status is retried.
  func perform(_ endpoint: Endpoint) async throws -> Data {
    let request = try urlRequest(for: endpoint)
    let owner: SessionIdentity?
    do {
      if let required = SessionIdentity.required { owner = required } else { owner = try await tokens.requestSession() }
    } catch {
      throw Self.failure(for: error)
    }
    return try await SessionIdentity.$required.withValue(owner) {
      try await performAuthenticated(request)
    }
  }

  private func performAuthenticated(_ request: URLRequest) async throws -> Data {
    let token = try await currentToken()
    let (data, response) = try await exchange(request, token: token)
    guard response.statusCode == 401 else { return try Self.successBody(data, response) }

    try Task.checkCancellation()
    let fresh = try await tokenAfterUnauthorized(refused: token)
    let (retryData, retryResponse) = try await exchange(request, token: fresh)
    guard retryResponse.statusCode != 401 else { throw APIError.unauthorized }
    return try Self.successBody(retryData, retryResponse)
  }

  /// The body of the 2xx answer to `endpoint`, sent with no token: the one route nobody signs in
  /// for (`POST /v1/demo/session`). The token provider is never asked, and a 401 is not refreshed:
  /// there is no session to refresh.
  func performSignedOut(_ endpoint: Endpoint) async throws -> Data {
    let request = try urlRequest(for: endpoint)
    let (data, response) = try await exchange(request, token: nil)
    return try Self.successBody(data, response)
  }

  /// The token to retry with after `refused` got a 401.
  ///
  /// When many calls are refused at once (the token was revoked, or expired early), they must
  /// share one refresh. Calls refused while a refresh is in flight join it: `forceRefresh()` on
  /// `SessionManager` is single-flight. A call refused *after* that refresh finished (its answer
  /// was slower) would start a second one, so it first asks for the current token: if the session
  /// already moved past the refused token, that one is used without refreshing again.
  func tokenAfterUnauthorized(refused: String) async throws -> String {
    let current = try await currentToken()
    if current != refused { return current }
    return try await refreshedToken()
  }

  /// The provider's valid token; an `AuthError` becomes what it means for an API call.
  private func currentToken() async throws -> String {
    do {
      return try await tokens.validAccessToken()
    } catch {
      throw Self.failure(for: error)
    }
  }

  /// A refreshed token (after a 401); an `AuthError` becomes what it means for an API call.
  private func refreshedToken() async throws -> String {
    do {
      return try await tokens.forceRefresh()
    } catch {
      throw Self.failure(for: error)
    }
  }

  /// One attempt: `request` with `token` (none for a signed-out call), through the transport.
  /// Every failure without an HTTP response is mapped; the response itself is returned whatever
  /// its status.
  private func exchange(_ request: URLRequest, token: String?) async throws -> (Data, HTTPURLResponse) {
    var request = request
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    do {
      return try await transport.send(request)
    } catch {
      throw Self.failure(for: TransportError.from(error))
    }
  }

  /// The body of a 2xx response, else the `APIError` the response stands for.
  static func successBody(_ data: Data, _ response: HTTPURLResponse) throws(APIError) -> Data {
    guard (200..<300).contains(response.statusCode) else {
      throw error(status: response.statusCode, body: data, retryAfter: HTTPRequestBuilder.retryAfter(response))
    }
    return data
  }
}
