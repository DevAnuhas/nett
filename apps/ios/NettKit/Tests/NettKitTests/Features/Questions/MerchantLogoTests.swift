import Foundation
import Testing

@testable import NettKit

@Suite("Questions: approved merchant assets")
struct MerchantLogoTests {
  @Test("the original spelling joins to an ID and the PNG request contains only the public asset")
  func assetRequest() throws {
    let origin = try #require(URL(string: "https://nett.example/old?discard=1"))
    let id = "12345678-1234-1234-1234-123456789abc"
    let logos = ["Sample Market": id]
    let asset = try #require(MerchantLogo(merchant: "Sample Market", logos: logos, webURL: origin))
    #expect(asset.url.absoluteString == "https://nett.example/api/merchant-logo/\(id)")
    #expect(asset.request.allHTTPHeaderFields == ["Accept": "image/png"])
    #expect(MerchantLogo(merchant: "SAMPLE MARKET", logos: logos, webURL: origin) == nil)
    #expect(MerchantLogo(merchant: "Sample Market", logos: ["Sample Market": "../asset"], webURL: origin) == nil)
  }

  @Test("missing assets and wrong content types keep the text header")
  func unavailable() async throws {
    let origin = try #require(URL(string: "https://nett.example"))
    let asset = try #require(MerchantLogo(
      merchant: "Sample Market", logos: ["Sample Market": "12345678-1234-1234-1234-123456789abc"], webURL: origin))
    let server = RecordingTransport([.empty(404), .json(200)])
    #expect(try await asset.png(using: server) == nil)
    #expect(try await asset.png(using: server) == nil)
  }
}
