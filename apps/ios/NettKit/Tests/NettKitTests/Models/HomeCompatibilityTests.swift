import Foundation
import Testing
@testable import NettKit

@Suite("Models: Home decodes from an older app function")
struct HomeCompatibilityTests {
  @Test("a /v1/home response without holdings (before app-api f469569) decodes with none")
  func withoutHoldings() throws {
    var object = try #require(try JSONSerialization.jsonObject(with: ModelFixture.data("home")) as? [String: Any])
    object.removeValue(forKey: "holdings")
    let data = try JSONSerialization.data(withJSONObject: object)
    let home = try JSONDecoder.nett.decode(HomeView.self, from: data)
    #expect(home.holdings.isEmpty)
    #expect(!home.accounts.isEmpty)
  }

  @Test("holdings, when sent, are read and survive a round trip")
  func withHoldings() throws {
    let home = try ModelFixture.decode(HomeView.self, "home")
    #expect(try ModelFixture.roundTrip(home) == home)
  }
}
