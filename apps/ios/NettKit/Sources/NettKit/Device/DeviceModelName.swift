import Foundation

/// The marketing name of this iPhone ("iPhone 14 Pro"), for the ingest device the app creates
/// (docs/ios/ARCHITECTURE.md §5). Identifiers from Apple's published device list; a model this
/// table does not know yet is plainly "iPhone".
public enum DeviceModelName {
  /// The name for this device, from `utsname.machine` (or the simulated model in a simulator).
  public static var current: String {
    name(machine: machineIdentifier(), environment: ProcessInfo.processInfo.environment)
  }

  /// `machine` is `utsname.machine` ("iPhone15,2"). In a simulator it is the Mac's architecture,
  /// and `SIMULATOR_MODEL_IDENTIFIER` names the simulated model.
  public static func name(machine: String, environment: [String: String] = [:]) -> String {
    if simulatorArchitectures.contains(machine) {
      guard let simulated = environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty else {
        return "iPhone Simulator"
      }
      return "\(name(machine: simulated)) (Simulator)"
    }
    if let known = names[machine] { return known }
    if machine.hasPrefix("iPad") { return "iPad" }
    return "iPhone"
  }

  static let simulatorArchitectures: Set<String> = ["arm64", "x86_64", "i386"]

  static let names: [String: String] = [
    "iPhone12,1": "iPhone 11",
    "iPhone12,3": "iPhone 11 Pro",
    "iPhone12,5": "iPhone 11 Pro Max",
    "iPhone12,8": "iPhone SE (2nd generation)",
    "iPhone13,1": "iPhone 12 mini",
    "iPhone13,2": "iPhone 12",
    "iPhone13,3": "iPhone 12 Pro",
    "iPhone13,4": "iPhone 12 Pro Max",
    "iPhone14,4": "iPhone 13 mini",
    "iPhone14,5": "iPhone 13",
    "iPhone14,2": "iPhone 13 Pro",
    "iPhone14,3": "iPhone 13 Pro Max",
    "iPhone14,6": "iPhone SE (3rd generation)",
    "iPhone14,7": "iPhone 14",
    "iPhone14,8": "iPhone 14 Plus",
    "iPhone15,2": "iPhone 14 Pro",
    "iPhone15,3": "iPhone 14 Pro Max",
    "iPhone15,4": "iPhone 15",
    "iPhone15,5": "iPhone 15 Plus",
    "iPhone16,1": "iPhone 15 Pro",
    "iPhone16,2": "iPhone 15 Pro Max",
    "iPhone17,1": "iPhone 16 Pro",
    "iPhone17,2": "iPhone 16 Pro Max",
    "iPhone17,3": "iPhone 16",
    "iPhone17,4": "iPhone 16 Plus",
    "iPhone17,5": "iPhone 16e",
    "iPhone18,1": "iPhone 17 Pro",
    "iPhone18,2": "iPhone 17 Pro Max",
    "iPhone18,3": "iPhone 17",
    "iPhone18,4": "iPhone Air",
    "iPhone18,5": "iPhone 17e",
  ]

  static func machineIdentifier() -> String {
    var info = utsname()
    uname(&info)
    return withUnsafeBytes(of: &info.machine) { bytes in
      String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
  }
}
