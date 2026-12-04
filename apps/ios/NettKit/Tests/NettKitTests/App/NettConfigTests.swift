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
      "NettSignInLinkHosts": "nettledger.com nett-ledger.vercel.app",
      "NettSignInLinkPath": "/auth/confirm",
      "NettSignInLinkType": "email",
      "NettSignInLinkVia": "app",
      "NettPasskeyRelyingParties": "nettledger.com nett-ledger.vercel.app",
      "NettAppGroup": "group.com.arnoandco.nett",
      "NettKeychainGroup": "FMS4W53T57.com.arnoandco.nett.shared",
      "NettAppKeychainGroup": "FMS4W53T57.com.arnoandco.nett",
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
    #expect(config.signInLink.hosts == ["nettledger.com", "nett-ledger.vercel.app"])
    #expect(config.signInLink.path == "/auth/confirm")
    #expect(config.signInLink.type == .email)
    #expect(config.signInLink.via == "app")
    #expect(config.keychainGroup == "FMS4W53T57.com.arnoandco.nett.shared")
    #expect(config.appKeychainGroup == "FMS4W53T57.com.arnoandco.nett")
    #expect(config.passkeyRelyingParties == ["nettledger.com", "nett-ledger.vercel.app"])
    #expect(config.client == "ios/1.0 (7)")
    #expect(config.goTrue().passkeyRelyingParties == config.passkeyRelyingParties)
    #expect(config.goTrue().signInLink == config.signInLink)
  }

  @Test("the passkey relying parties: plain hosts, any case and spacing; anything else is refused")
  func passkeyRelyingParties() throws {
    let spaced = try NettConfig(info: Self.info(["NettPasskeyRelyingParties": " Nett-Ledger.Vercel.App \t"]))
    #expect(spaced.passkeyRelyingParties == ["nett-ledger.vercel.app"])
    for bad in ["https://nett-ledger.vercel.app", "nett-ledger.vercel.app/path", "nett ledger"] {
      #expect(throws: NettConfigError.invalid("NettPasskeyRelyingParties")) {
        try NettConfig(info: Self.info(["NettPasskeyRelyingParties": bad]))
      }
    }
  }

  @Test("the sign-in link's hosts: any whitespace between them, any case, one is enough")
  func linkHosts() throws {
    let spaced = try NettConfig(info: Self.info(["NettSignInLinkHosts": "  NettLedger.com\tnett-ledger.vercel.app  "]))
    #expect(spaced.signInLink.hosts == ["nettledger.com", "nett-ledger.vercel.app"])
    let one = try NettConfig(info: Self.info(["NettSignInLinkHosts": "staging.example.test"]))
    #expect(one.signInLink.hosts == ["staging.example.test"])
  }

  @Test(
    "a sign-in link host that is not a plain host name is refused",
    arguments: ["https://nettledger.com", "nettledger.com/auth", "nettledger.com:443", "nettledger.com, nett-ledger.vercel.app", "localhost"])
  func badLinkHosts(_ hosts: String) {
    #expect(throws: NettConfigError.invalid("NettSignInLinkHosts")) {
      try NettConfig(info: Self.info(["NettSignInLinkHosts": hosts]))
    }
  }

  @Test("a sign-in link path must be a plain absolute path", arguments: ["auth/confirm", "/auth/confirm?x=1", "/", "/auth/../x"])
  func badLinkPath(_ path: String) {
    #expect(throws: NettConfigError.invalid("NettSignInLinkPath")) {
      try NettConfig(info: Self.info(["NettSignInLinkPath": path]))
    }
  }

  @Test(
    "only a sign-in type can be the link's type: never recovery, invite or email change",
    arguments: ["recovery", "invite", "email_change", "EMAIL", "otp"])
  func badLinkType(_ type: String) {
    #expect(throws: NettConfigError.invalid("NettSignInLinkType")) {
      try NettConfig(info: Self.info(["NettSignInLinkType": type]))
    }
  }

  @Test("the link's via must be a plain lower-case word", arguments: ["APP", "a pp", "app&x=1", "ápp"])
  func badLinkVia(_ via: String) {
    #expect(throws: NettConfigError.invalid("NettSignInLinkVia")) {
      try NettConfig(info: Self.info(["NettSignInLinkVia": via]))
    }
  }

  @Test(
    "there is no sign-in mode: a mode key from an earlier build is not read and changes nothing",
    arguments: [
      ["NettEmailSignInMode": "code"], ["NettEmailSignInMode": "pkce"], ["NettEmailSignInMode": "nonsense"],
      ["NettEmailLinkMode": "token_hash"], ["NettEmailLinkMode": "pkce"],
    ])
  func noMode(_ stale: [String: String]) throws {
    #expect(try NettConfig(info: Self.info(stale)) == NettConfig(info: Self.info()))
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
    #expect(try NettConfig(info: Self.info(["NettAppKeychainGroup": group])).appKeychainGroup == nil)
  }

  @Test("the app's own Keychain group is optional: the extensions' Info.plists have none")
  func appKeychainGroupOptional() throws {
    var info = Self.info()
    info.removeValue(forKey: "NettAppKeychainGroup")
    #expect(try NettConfig(info: info).appKeychainGroup == nil)
  }

  @Test("required keys must be present and resolved", arguments: [
      "NettSupabaseURL", "NettAppAPIURL", "NettIngestURL", "NettWebURL", "NettSignInLinkHosts",
      "NettSignInLinkPath", "NettSignInLinkType", "NettSignInLinkVia", "NettPasskeyRelyingParties",
      "NettAppGroup", "NettURLScheme",
    ])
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
