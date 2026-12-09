import Foundation
import Observation

/// Settings → Profile (the web's ProfileForm): your name, when the evening digest comes and which
/// day nett asks you to count cash. Base currency and time zone are shown, not edited: `PATCH
/// /v1/me` takes only `displayName`, `digestHour`, `cashCheckWeekday` and `pushThresholdMajor`
/// (the threshold lives in Notifications).
@MainActor
@Observable
public final class ProfileFormModel {
  public private(set) var profile: ProfileView
  public var displayName: String
  public var digestHour: Int
  public var cashCheckWeekday: Int
  public private(set) var isSaving = false
  public private(set) var message: String?
  /// Bumped after each successful save (the view's success haptic).
  public private(set) var saves = 0

  private let api: any NettAPI

  public static let maxNameLength = 80

  public init(profile: ProfileView, api: any NettAPI) {
    self.profile = profile
    self.api = api
    displayName = profile.displayName ?? ""
    digestHour = profile.digestHour
    cashCheckWeekday = profile.cashCheckWeekday
  }

  private func load(_ saved: ProfileView) {
    profile = saved
    displayName = saved.displayName ?? ""
    digestHour = saved.digestHour
    cashCheckWeekday = saved.cashCheckWeekday
  }

  /// The web's 24 options, in this iPhone's clock: "8:00 PM", or "20:00" where the iPhone shows
  /// 24-hour time (UX audit, 9 Dec 2026: they were fixed 12-hour text).
  public static var hours: [(value: Int, label: String)] { hourOptions(locale: .autoupdatingCurrent) }

  /// The 24 options as `locale` writes an hour on the clock.
  nonisolated public static func hourOptions(locale: Locale) -> [(value: Int, label: String)] {
    let style = Date.FormatStyle(locale: locale, timeZone: .gmt).hour(.defaultDigits(amPM: .abbreviated)).minute()
    return (0..<24).map { hour in
      (hour, Date(timeIntervalSinceReferenceDate: TimeInterval(hour * 3600)).formatted(style))
    }
  }

  public static let weekdays: [(value: Int, label: String)] = [
    "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
  ].enumerated().map { ($0.offset, $0.element) }

  private var trimmedName: String { displayName.trimmingCharacters(in: .whitespacesAndNewlines) }

  /// What would be sent: only the fields that changed. Nil when nothing did, or the name is too
  /// long (then `nameProblem` says so).
  public var patch: ProfilePatch? {
    guard nameProblem == nil else { return nil }
    var patch = ProfilePatch()
    var changed = false
    if trimmedName != (profile.displayName ?? "") {
      patch.displayName = trimmedName.isEmpty ? .null : .value(trimmedName)
      changed = true
    }
    if digestHour != profile.digestHour {
      patch.digestHour = digestHour
      changed = true
    }
    if cashCheckWeekday != profile.cashCheckWeekday {
      patch.cashCheckWeekday = cashCheckWeekday
      changed = true
    }
    return changed ? patch : nil
  }

  public var nameProblem: String? {
    trimmedName.count > Self.maxNameLength ? "Keep your name to \(Self.maxNameLength) characters." : nil
  }

  public var hasChanges: Bool { patch != nil }

  /// "Save profile". Returns the saved profile (the shell keeps its copy in step).
  @discardableResult
  public func save() async -> ProfileView? {
    guard !isSaving, let patch else { return nil }
    isSaving = true
    defer { isSaving = false }
    message = nil
    do {
      let saved = try await api.updateMe(patch)
      load(saved)
      saves += 1
      return saved
    } catch {
      message = APIError.userMessage(for: error)
      return nil
    }
  }

  /// A fresher profile (pull to refresh): edits in progress are kept, the rest follows.
  public func replace(with fresh: ProfileView) {
    let editedName = trimmedName != (profile.displayName ?? "")
    let editedHour = digestHour != profile.digestHour
    let editedDay = cashCheckWeekday != profile.cashCheckWeekday
    profile = fresh
    if !editedName { displayName = fresh.displayName ?? "" }
    if !editedHour { digestHour = fresh.digestHour }
    if !editedDay { cashCheckWeekday = fresh.cashCheckWeekday }
  }
}
