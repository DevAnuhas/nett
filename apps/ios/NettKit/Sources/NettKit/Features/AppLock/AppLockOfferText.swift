/// What setup says when it offers the lock (owner, 4 Dec 2026: off for someone new, offered in
/// setup with Enable Face ID / Not now). Named for this iPhone's method: Face ID, Touch ID or Optic
/// ID (setup offers it only with one of them).
public enum AppLockOfferText {
  public static let eyebrow = "Set up Nett"

  /// "Lock Nett with Face ID?"
  public static func title(_ method: DeviceOwnerMethod) -> String { "Lock Nett with \(method.name)?" }

  public static func body(_ method: DeviceOwnerMethod) -> String {
    "Nett will ask for \(method.name) when it opens and when you come back to it, so no one else can see your money on this iPhone."
  }

  /// The primary button: "Enable Face ID". Face ID is asked only when it is tapped.
  public static func enable(_ method: DeviceOwnerMethod) -> String { "Enable \(method.name)" }

  public static let notNow = "Not now"

  public static let footnote = "You can change this any time in Settings."

  /// The method's SF Symbol.
  public static func symbol(_ method: DeviceOwnerMethod) -> String {
    switch method {
    case .faceID: "faceid"
    case .touchID: "touchid"
    case .opticID: "opticid"
    case .passcode, .unavailable: "lock"
    }
  }
}
