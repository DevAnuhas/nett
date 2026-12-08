import Foundation

/// Public assets are looked up by the stored merchant name, then fetched by asset ID alone.
public struct MerchantLogo: Hashable, Sendable {
  public let url: URL

  public init?(merchant: String?, logos: [String: String], webURL: URL) {
    guard let merchant, let asset = logos[merchant].flatMap(UUID.init(uuidString:)),
      var origin = URLComponents(url: webURL, resolvingAgainstBaseURL: false),
      origin.scheme == "https", origin.host != nil, origin.user == nil, origin.password == nil
    else { return nil }
    origin.path = "/api/merchant-logo/\(asset.uuidString.lowercased())"
    origin.query = nil
    origin.fragment = nil
    guard let url = origin.url else { return nil }
    self.url = url
  }

  public var request: URLRequest {
    var request = URLRequest(url: url)
    request.setValue("image/png", forHTTPHeaderField: "Accept")
    return request
  }

  public func png(using transport: any HTTPTransport) async throws -> Data? {
    let (data, response) = try await transport.send(request)
    guard response.url == url, response.statusCode == 200, response.mimeType == "image/png",
      data.count <= 512 * 1024, data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10])
    else { return nil }
    return data
  }
}
