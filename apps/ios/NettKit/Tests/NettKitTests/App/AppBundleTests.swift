import Foundation
import Testing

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
