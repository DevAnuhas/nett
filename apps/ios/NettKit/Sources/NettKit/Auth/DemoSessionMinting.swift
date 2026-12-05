import Foundation

/// Where "Explore the demo" gets the demo's one-time token: the app API's
/// `POST /v1/demo/session`, asked while nobody is signed in (docs/ios/API.md "Explore the demo").
public protocol DemoSessionMinting: Sendable {
  func demoSession() async throws -> DemoSession
}

extension LiveNettAPI: DemoSessionMinting {}
