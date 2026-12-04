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
