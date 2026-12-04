import Foundation
import Observation

/// Settings → Devices (the web's DevicesSection): every phone that sends bank texts, each with its
/// own write-only token, and Revoke after a confirmation naming the phone. This iPhone's own device
/// is shown but managed in Text capture ("Stop saving texts"), which also stops the app from
/// making it again.
@MainActor
@Observable
public final class DevicesModel {
  public private(set) var devices: [DeviceView] = []
  /// Where VoiceOver focus goes after a revoke: the next phone, else the section heading.
  public private(set) var focusAfterRevoke: FocusRequest<RemovalFocus<String>>?
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: String?
  public private(set) var revoking: Set<String> = []
  public private(set) var actionError: String?
  /// Bumped after each successful revoke (the view's success haptic).
  public private(set) var writes = 0

  /// The device this iPhone saves texts with (from its Keychain item), if any.
  public let thisDeviceId: String?
  private let api: any NettAPI

  public init(api: any NettAPI, thisDeviceId: String?) {
    self.api = api
    self.thisDeviceId = thisDeviceId
  }

  public static let intro = "Each phone gets a token that can only send bank SMS. It can never read your ledger."
  public static let thisIPhone = "This iPhone"
  public static let thisIPhoneNote = "To stop this iPhone saving texts, use Text capture."
  public static let empty = "No phones send texts to Nett yet."

  /// The web's RevokeButton copy for a device.
  public enum Confirm {
    public static let title = "Revoke this device?"
    public static let message =
      "Its Shortcut stops sending SMS to Nett at once. You can add the phone again with a new token."
    public static func button(_ device: DeviceView) -> String { "Revoke \(device.name)" }
  }

  public func isThisIPhone(_ device: DeviceView) -> Bool { device.id == thisDeviceId }

  /// Phones still connected (the server lists revoked ones last; the web hides them).
  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    do {
      devices = try await api.devices().filter { $0.revokedAt == nil }
      loadError = nil
      hasLoaded = true
    } catch {
      loadError = APIError.userMessage(for: error)
    }
  }

  /// "Revoke <name>" after the confirmation. True when it is gone (already gone counts). Never this
  /// iPhone's device: that goes through Text capture.
  @discardableResult
  public func revoke(_ device: DeviceView) async -> Bool {
    guard !isThisIPhone(device), !revoking.contains(device.id) else { return false }
    revoking.insert(device.id)
    defer { revoking.remove(device.id) }
    actionError = nil
    do {
      try await api.revokeDevice(id: device.id)
    } catch APIError.notFound {
      // Already revoked elsewhere: the outcome is the same.
    } catch {
      actionError = APIError.userMessage(for: error)
      return false
    }
    focusAfterRevoke = FocusRequest(.after(removing: device.id, from: devices.map(\.id)), serial: writes + 1)
    devices.removeAll { $0.id == device.id }
    writes += 1
    return true
  }

  /// "Last message yesterday, 9:15 AM. 12 SMS. Token nett_dev_ab…" (the web's line).
  public static func line(_ device: DeviceView, dates: SettingsDates) -> String {
    let heard = device.lastUsedAt.map { "Last message \(dates.dayAndTime($0))" } ?? "No messages yet"
    return "\(heard). \(device.smsCount) SMS. Token \(device.tokenPrefix)…"
  }
}
