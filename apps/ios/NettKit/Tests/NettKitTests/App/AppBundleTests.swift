import Foundation
import Testing

@testable import NettKit

/// The app's build settings and Info.plists, read from the repo, so the owner's decisions about
/// what ships in the bundle stay in the files that ship.
enum AppBundleFiles {
  /// The `NAME = value` lines of a file in `apps/ios/Config/`. Comments are dropped: xcconfig reads
  /// `//` as a comment even inside a value.
  static func xcconfig(_ name: String) throws -> [String: String] {
    let text = try String(contentsOf: KitRepo.url("apps/ios/Config/\(name)"), encoding: .utf8)
    var values: [String: String] = [:]
    for line in text.split(separator: "\n") {
      let code = line.components(separatedBy: "//")[0].trimmingCharacters(in: .whitespaces)
      guard !code.hasPrefix("#"), let equals = code.firstIndex(of: "=") else { continue }
      let key = code[..<equals].trimmingCharacters(in: .whitespaces)
      values[key] = code[code.index(after: equals)...].trimmingCharacters(in: .whitespaces)
    }
    return values
  }

  /// An Info.plist in `apps/ios/Config/`, its `$(...)` build settings unexpanded.
  static func infoPlist(_ name: String) throws -> [String: Any] {
    let data = try KitRepo.data("apps/ios/Config/\(name)")
    return try #require(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
  }
}

@Suite("App: identity in the build settings")
struct AppIdentityTests {
  @Test("the Home Screen name is Nett, capitalised (owner, A1)")
  func displayName() throws {
    #expect(try AppBundleFiles.xcconfig("Identity.xcconfig")["NETT_DISPLAY_NAME"] == "Nett")
  }

  @Test(
    "the app, the share sheet's extension and the widgets all carry that name",
    arguments: ["Nett.xcconfig", "NettShare.xcconfig", "NettWidgets.xcconfig"])
  func everyTarget(file: String) throws {
    #expect(try AppBundleFiles.xcconfig(file)["INFOPLIST_KEY_CFBundleDisplayName"] == "$(NETT_DISPLAY_NAME)")
  }

  @Test(
    "no Info.plist sets its own display name over the build setting",
    arguments: ["Nett-Info.plist", "NettShare-Info.plist", "NettWidgets-Info.plist"])
  func noOverride(file: String) throws {
    let info = try AppBundleFiles.infoPlist(file)
    #expect(info["CFBundleDisplayName"] == nil)
    #expect(info["CFBundleName"] == nil)
  }
}

@Suite("App: the launch screen")
struct LaunchScreenTests {
  static let markSet = "apps/ios/Nett/Resources/Assets.xcassets/LaunchMark.imageset"

  static func launchScreen() throws -> [String: Any] {
    try #require(try AppBundleFiles.infoPlist("Nett-Info.plist")["UILaunchScreen"] as? [String: Any])
  }

  @Test("it is declared, not generated (a generated one is a blank flash)")
  func declared() throws {
    #expect(try AppBundleFiles.xcconfig("Nett.xcconfig")["INFOPLIST_KEY_UILaunchScreen_Generation"] == nil)
    let screen = try Self.launchScreen()
    #expect(screen["UIImageName"] as? String == "LaunchMark")
    #expect(screen["UIImageRespectsSafeAreaInsets"] as? Bool == false, "centred on the whole screen, as the splash is")
  }

  @Test("the background is the page colour set: Deep forest in dark, the system grouped background in light")
  func background() throws {
    #expect(try Self.launchScreen()["UIColorName"] as? String == "Palette/Page")
    let data = try KitRepo.data("apps/ios/Shared/Palette.xcassets/Palette/Page.colorset/Contents.json")
    let colors = try #require(KitJSON.object(data)?["colors"] as? [[String: Any]])
    let light = try #require(colors.first { $0["appearances"] == nil }?["color"] as? [String: Any])
    #expect(light["reference"] as? String == "systemGroupedBackgroundColor")
    let dark = try #require(colors.first { $0["appearances"] != nil }?["color"] as? [String: Any])
    let parts = try #require(dark["components"] as? [String: String])
    #expect([parts["red"], parts["green"], parts["blue"]] == ["0x07", "0x0C", "0x0A"])
  }

  @Test("the mark is one vector image with a light and a dark variant")
  func markAsset() throws {
    let contents = try #require(KitJSON.object(try KitRepo.data("\(Self.markSet)/Contents.json")))
    #expect((contents["properties"] as? [String: Any])?["preserves-vector-representation"] as? Bool == true)
    let images = try #require(contents["images"] as? [[String: Any]])
    #expect(images.count == 2)
    #expect(images.first { $0["appearances"] == nil }?["filename"] as? String == "launch-mark.svg")
    let dark = try #require(images.first { $0["appearances"] != nil })
    #expect(dark["filename"] as? String == "launch-mark-dark.svg")
    #expect(
      (dark["appearances"] as? [[String: String]]) == [["appearance": "luminosity", "value": "dark"]])
  }

  @Test("both variants: the brand mark's shapes at the same size, no text", arguments: ["launch-mark.svg", "launch-mark-dark.svg"])
  func markFiles(file: String) throws {
    let svg = String(decoding: try KitRepo.data("\(Self.markSet)/\(file)"), as: UTF8.self)
    let brand = String(decoding: try KitRepo.data("brand/nett-mark.svg"), as: UTF8.self)
    #expect(svg.contains(#"width="96" height="96" viewBox="0 0 64 64""#))
    #expect(!svg.contains("<text"))
    // The geometry is brand/nett-mark.svg's: a circle and two bars; only the colours differ.
    for shape in [#"<circle cx="32" cy="32" r="30""#, #"<rect x="18" y="23" width="28" height="5.5" rx="2.75""#,
      #"<rect x="18" y="35.5" width="28" height="5.5" rx="2.75""#]
    {
      #expect(svg.contains(shape))
      #expect(brand.contains(shape))
    }
  }

  @Test("the light mark is the light accent with white bars; the dark one is the brand's mint")
  func markColours() throws {
    let light = String(decoding: try KitRepo.data("\(Self.markSet)/launch-mark.svg"), as: UTF8.self)
    let dark = String(decoding: try KitRepo.data("\(Self.markSet)/launch-mark-dark.svg"), as: UTF8.self)
    #expect(light.contains(##"fill="#187A42""##) && light.contains(##"fill="#FFFFFF""##))
    #expect(dark.contains(##"fill="#86E3A8""##) && dark.contains(##"fill="#0E1A14""##))
  }
}

/// `$(NAME)` references in an xcconfig value, resolved against Identity.xcconfig (recursively).
enum XcconfigValues {
  static func resolve(_ value: String, in values: [String: String], depth: Int = 0) -> String {
    guard depth < 8 else { return value }
    var result = value
    for match in value.matches(of: /\$\(([A-Z_]+)\)/) {
      let name = String(match.1)
      guard let raw = values[name] else { continue }
      result = result.replacingOccurrences(of: "$(\(name))", with: resolve(raw, in: values, depth: depth + 1))
    }
    return result
  }
}

@Suite("App: web domains, sign-in links and passkeys in the build settings (owner, 4 Dec 2026)")
struct AppDomainTests {
  static func identity() throws -> [String: String] { try AppBundleFiles.xcconfig("Identity.xcconfig") }

  static func associatedDomains() throws -> [String] {
    let data = try KitRepo.data("apps/ios/Config/Nett.entitlements")
    let plist = try #require(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
    return try #require(plist["com.apple.developer.associated-domains"] as? [String])
  }

  static func resolvedDomains() throws -> [String] {
    let identity = try identity()
    return try associatedDomains().map { XcconfigValues.resolve($0, in: identity) }
  }

  @Test("the hosts: nettledger.com, and nett-ledger.vercel.app through the move")
  func hosts() throws {
    let identity = try Self.identity()
    #expect(identity["NETT_DOMAIN_HOST"] == "nettledger.com")
    #expect(identity["NETT_VERCEL_HOST"] == "nett-ledger.vercel.app")
    #expect(XcconfigValues.resolve(identity["NETT_WEB_HOST"] ?? "", in: identity) == "nett-ledger.vercel.app", "the web app opened until the cutover")
  }

  @Test("associated domains: applinks and webcredentials on both hosts, through variables only")
  func associatedDomains() throws {
    #expect(
      try Self.resolvedDomains().sorted() == [
        "applinks:nett-ledger.vercel.app", "applinks:nettledger.com",
        "webcredentials:nett-ledger.vercel.app", "webcredentials:nettledger.com",
      ])
    for entry in try Self.associatedDomains() {
      #expect(entry.contains("$("), "\(entry) names a host instead of an Identity.xcconfig variable")
    }
  }

  @Test("existing passkeys keep working: their relying party stays a webcredentials domain")
  func passkeyRelyingParty() throws {
    let fixture = try KitRepo.fixture("auth/passkey-authentication-options.json")
    let rpId = try #require((KitJSON.object(fixture)?["options"] as? [String: Any])?["rpId"] as? String)
    #expect(rpId == "nett-ledger.vercel.app")
    #expect(try Self.resolvedDomains().contains("webcredentials:\(rpId)"))
  }

  @Test("the passkey relying parties are exactly the webcredentials domains, through variables only")
  func passkeyRelyingPartiesAreWebcredentials() throws {
    let identity = try Self.identity()
    let raw = try #require(identity["NETT_PASSKEY_RP_HOSTS"])
    #expect(raw.contains("$("), "names hosts instead of the host variables")
    let hosts = Set(XcconfigValues.resolve(raw, in: identity).split(separator: " ").map(String.init))
    let webcredentials = Set(
      try Self.resolvedDomains().filter { $0.hasPrefix("webcredentials:") }.map { String($0.dropFirst("webcredentials:".count)) })
    #expect(hosts == webcredentials)
    #expect(hosts == ["nettledger.com", "nett-ledger.vercel.app"])
  }

  @Test("only the app has its own Keychain group (the pending sign-in); the extensions never read it")
  func appKeychainGroup() throws {
    #expect(try AppBundleFiles.infoPlist("Nett-Info.plist")["NettAppKeychainGroup"] as? String
      == "$(DEVELOPMENT_TEAM).$(PRODUCT_BUNDLE_IDENTIFIER)")
    for file in ["NettShare-Info.plist", "NettWidgets-Info.plist"] {
      #expect(try AppBundleFiles.infoPlist(file)["NettAppKeychainGroup"] == nil, "\(file)")
    }
  }

  @Test("every sign-in link host opens the app: each one is an applinks domain")
  func linkHostsAreAppLinks() throws {
    let identity = try Self.identity()
    let hosts = XcconfigValues.resolve(try #require(identity["NETT_SIGN_IN_LINK_HOSTS"]), in: identity)
      .split(separator: " ").map(String.init)
    #expect(hosts == ["nettledger.com", "nett-ledger.vercel.app"])
    let applinks = try Self.resolvedDomains().filter { $0.hasPrefix("applinks:") }.map { String($0.dropFirst("applinks:".count)) }
    #expect(Set(hosts) == Set(applinks))
    #expect(identity["NETT_SIGN_IN_LINK_PATH"] == "/auth/confirm")
    #expect(identity["NETT_SIGN_IN_LINK_TYPE"] == "email")
    #expect(identity["NETT_SIGN_IN_LINK_VIA"] == "app", "the template's mark on a link asked for in the app")
  }

  @Test("no email sign-in mode or switch anywhere: not in the build settings, the Info.plists or the code")
  func noModeSwitch() throws {
    let config = KitRepo.url("apps/ios/Config")
    let xcconfigs = try FileManager.default.contentsOfDirectory(atPath: config.path).filter { $0.hasSuffix(".xcconfig") }
    #expect(xcconfigs.contains("Base.xcconfig") && xcconfigs.contains("Identity.xcconfig"))
    for file in xcconfigs {
      for key in try AppBundleFiles.xcconfig(file).keys {
        #expect(!key.contains("SIGN_IN_MODE") && !key.contains("LINK_MODE"), "\(file) sets \(key)")
      }
    }
    for file in ["Nett-Info.plist", "NettShare-Info.plist", "NettWidgets-Info.plist"] {
      for key in try AppBundleFiles.infoPlist(file).keys {
        #expect(!key.contains("SignInMode") && !key.contains("LinkMode"), "\(file) has \(key)")
      }
    }
    let sources = try SwiftSource.files(in: ["NettKit/Sources", "Nett", "NettShare", "NettWidgets", "Shared"])
    #expect(sources.count > 100)
    for source in sources {
      let code = String(decoding: source.code, as: UTF8.self)
      for name in ["EmailSignInMode", "EmailLinkMode", "emailSignInMode", "emailLinkMode", "requestEmailCode"] {
        #expect(!code.contains(name), "\(source.path) still names \(name)")
      }
    }
  }

  @Test(
    "every target carries the sign-in keys NettConfig reads, from the build settings",
    arguments: ["Nett-Info.plist", "NettShare-Info.plist", "NettWidgets-Info.plist"])
  func plistKeys(file: String) throws {
    let info = try AppBundleFiles.infoPlist(file)
    #expect(info["NettSignInLinkHosts"] as? String == "$(NETT_SIGN_IN_LINK_HOSTS)")
    #expect(info["NettSignInLinkPath"] as? String == "$(NETT_SIGN_IN_LINK_PATH)")
    #expect(info["NettSignInLinkType"] as? String == "$(NETT_SIGN_IN_LINK_TYPE)")
    #expect(info["NettSignInLinkVia"] as? String == "$(NETT_SIGN_IN_LINK_VIA)")
    #expect(info["NettPasskeyRelyingParties"] as? String == "$(NETT_PASSKEY_RP_HOSTS)")
    #expect(info["NettEmailLinkMode"] == nil)
    #expect(info["NettEmailSignInMode"] == nil)
  }

  @Test("the shipped values parse: the app's Info.plist, resolved, is a valid configuration")
  func shippedConfigParses() throws {
    let base = try AppBundleFiles.xcconfig("Base.xcconfig")
    let values = try Self.identity().merging(base) { identity, _ in identity }
    var info: [String: Any] = [:]
    for (key, value) in try AppBundleFiles.infoPlist("Nett-Info.plist") {
      guard key.hasPrefix("Nett"), let raw = value as? String else { continue }
      info[key] = XcconfigValues.resolve(raw, in: values).replacingOccurrences(of: "$(SLASH)", with: "/")
    }
    info["NettKeychainGroup"] = "FMS4W53T57.com.arnoandco.nett.shared"
    let config = try NettConfig(info: info)
    #expect(
      config.signInLink
        == SignInLink(hosts: ["nettledger.com", "nett-ledger.vercel.app"], path: "/auth/confirm", type: .email, via: "app"))
    #expect(config.webURL.absoluteString == "https://nett-ledger.vercel.app")
  }

  @Test("export compliance: the app says it uses no non-exempt encryption")
  func encryption() throws {
    #expect(try AppBundleFiles.xcconfig("Nett.xcconfig")["INFOPLIST_KEY_ITSAppUsesNonExemptEncryption"] == "NO")
  }
}
