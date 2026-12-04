import Foundation
import Testing
@testable import NettKit

@Suite("App: configuration from Info.plist")
struct NettConfigTests {
  static func info(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var info: [String: Any] = [
      "NettSupabaseURL": "https://qvyiwmqswyertmqhqugc.supabase.co",
      "NettSupabasePublishableKey": "sb_publishable_TEST",
      "NettAppAPIURL": "https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/app",
      "NettIngestURL": "https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/ingest",
      "NettWebURL": "https://nett-ledger.vercel.app",
      "NettEmailLinkMode": "pkce",
      "NettAppGroup": "group.com.arnoandco.nett",
      "NettKeychainGroup": "FMS4W53T57.com.arnoandco.nett.shared",
      "NettURLScheme": "nett",
      "CFBundleShortVersionString": "1.0",
      "CFBundleVersion": "7",
    ]
    for (key, value) in overrides { info[key] = value }
    return info
  }

  @Test("a complete Info.plist parses, with the client header from the version and build")
  func complete() throws {
    let config = try NettConfig(info: Self.info())
    #expect(config.isComplete)
    #expect(config.appAPIURL.absoluteString.hasSuffix("/functions/v1/app"))
    #expect(config.emailLinkMode == .pkce)
    #expect(config.keychainGroup == "FMS4W53T57.com.arnoandco.nett.shared")
    #expect(config.client == "ios/1.0 (7)")
  }

  @Test("token_hash mode is read")
  func tokenHash() throws {
    #expect(try NettConfig(info: Self.info(["NettEmailLinkMode": "token_hash"])).emailLinkMode == .tokenHash)
  }

  @Test("a missing publishable key is allowed but marks the config incomplete", arguments: ["", "  ", "$(NETT_SUPABASE_PUBLISHABLE_KEY)"])
  func missingKey(_ key: String) throws {
    let config = try NettConfig(info: Self.info(["NettSupabasePublishableKey": key]))
    #expect(!config.isComplete)
    #expect(config.publishableKey.isEmpty)
  }

  @Test("an unresolved team prefix leaves the keychain group unset", arguments: [".com.arnoandco.nett.shared", "$(DEVELOPMENT_TEAM).x", ""])
  func noTeamPrefix(_ group: String) throws {
    #expect(try NettConfig(info: Self.info(["NettKeychainGroup": group])).keychainGroup == nil)
  }

  @Test("required keys must be present and resolved", arguments: ["NettSupabaseURL", "NettAppAPIURL", "NettIngestURL", "NettWebURL", "NettEmailLinkMode", "NettAppGroup", "NettURLScheme"])
  func required(_ key: String) {
    var info = Self.info()
    info.removeValue(forKey: key)
    #expect(throws: NettConfigError.missing(key)) { try NettConfig(info: info) }
    #expect(throws: NettConfigError.missing(key)) { try NettConfig(info: Self.info([key: "$(UNSET)"])) }
  }

  @Test("URLs must be http(s) with a host", arguments: ["ftp://x.example", "not a url", "https://"])
  func badURL(_ value: String) {
    #expect(throws: NettConfigError.invalid("NettAppAPIURL")) {
      try NettConfig(info: Self.info(["NettAppAPIURL": value]))
    }
  }

  @Test("an unknown email link mode is refused")
  func badMode() {
    #expect(throws: NettConfigError.invalid("NettEmailLinkMode")) {
      try NettConfig(info: Self.info(["NettEmailLinkMode": "magic"]))
    }
  }

  @Test("previews compose without touching the network or the real keychain")
  @MainActor
  func previewServices() async throws {
    let services = AppServices.preview()
    #expect(services.appGroupURL == nil)
    #expect(services.config == .preview)
    let home = try await services.api.home(queueLimit: nil)
    #expect(!home.accounts.isEmpty)
  }
}
