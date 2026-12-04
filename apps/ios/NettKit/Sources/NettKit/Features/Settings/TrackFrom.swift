import Foundation
import Observation

/// "Track from", the first day Nett counts, worded as the web words it
/// (`apps/web/src/lib/settings/track-from.ts`, `components/settings/track-from-form.tsx`) with the
/// name capitalised. Statement rows and SMS from before the day are left out; a new day applies to
/// what arrives from then on (the server never moves what is already in the ledger). Pure.
public enum TrackFromText {
  /// The line above the picker, the web's `trackFromLine`: "Nett starts counting from 1 Nov"; with
  /// no day (owners from before Track from, the demo) everything counts, and the line says so.
  public static func line(_ trackFrom: String?, today: LocalDate) -> String {
    guard let trackFrom else { return "Nett counts everything you've added. Pick a day to start counting from." }
    return "Nett starts counting from \(DayText.shortDate(trackFrom, today: today))"
  }

  /// Under the line, the web's words.
  public static let explanation =
    "Statements and SMS from before this day are left out. A new date applies to what arrives from now on."

  /// The picker's label, the web's.
  public static let pickerLabel = "Start counting from"

  /// The save button names its outcome, as the web's does: "Count from 1 Nov".
  public static func saveTitle(_ day: LocalDate, today: LocalDate) -> String {
    "Count from \(DayText.shortDate(day.description, today: today))"
  }

  /// Settings' "Tracking from" row: "1 Nov", "1 Dec 2025", or "Everything" with no day.
  public static func rowValue(_ trackFrom: String?, today: LocalDate) -> String {
    trackFrom.map { DayText.shortDate($0, today: today) } ?? "Everything"
  }
}

/// The Track from editor (Settings → Tracking from, and the first setup step): the line, a picker
/// with any day up to today, and "Count from 1 Nov", which saves it (`PATCH /v1/me` `trackFrom`).
/// Nothing is written until that button is tapped.
@MainActor
@Observable
public final class TrackFromModel {
  /// `PATCH /v1/me` (the app's `api.updateMe`); the profile it returns becomes the shell's.
  public typealias Save = @Sendable (ProfilePatch) async throws -> ProfileView

  /// The first day Nett counts, as the server has it (nil: everything counts).
  public private(set) var trackFrom: String?
  /// The day in the picker: the saved day, else the first of this month.
  public var selection: LocalDate
  /// Today in the owner's time zone: the latest day the picker offers.
  public let today: LocalDate
  /// The owner's time zone: the picker shows days in it, as the server counts them.
  public let timeZone: TimeZone
  public private(set) var isSaving = false
  /// Why the last save failed, in words.
  public private(set) var message: String?
  /// Bumped after each successful save (the view's success haptic).
  public private(set) var saves = 0

  private let countsSuggestedWhenUnset: Bool
  private let save: Save

  /// - Parameters:
  ///   - countsSuggestedWhenUnset: the first setup step: its Continue saves the first of this
  ///     month when no day is set, so the line names that day rather than "everything" (the web's
  ///     `countingFrom`).
  public init(profile: ProfileView, now: Date, countsSuggestedWhenUnset: Bool = false, save: @escaping Save) {
    let zone = TimeZone(identifier: profile.timeZone) ?? .current
    let today = LocalDate(containing: now, in: zone)
    timeZone = zone
    self.today = today
    trackFrom = profile.trackFrom
    selection = profile.trackFrom.flatMap(LocalDate.init) ?? today.firstOfMonth
    self.countsSuggestedWhenUnset = countsSuggestedWhenUnset
    self.save = save
  }

  /// The first of this month: where the picker starts when no day is set.
  public var suggested: LocalDate { today.firstOfMonth }

  /// "Nett starts counting from 1 Nov" (or the wording for everything counting).
  public var line: String {
    TrackFromText.line(trackFrom ?? (countsSuggestedWhenUnset ? suggested.description : nil), today: today)
  }

  /// "Count from 1 Nov": the day in the picker.
  public var saveTitle: String { TrackFromText.saveTitle(selection, today: today) }

  /// A day up to today that is not the one saved already.
  public var canSave: Bool { !isSaving && selection <= today && selection.description != trackFrom }

  /// "Count from …". Returns the saved profile (the shell keeps its copy in step).
  @discardableResult
  public func saveSelection() async -> ProfileView? {
    guard canSave else { return nil }
    isSaving = true
    defer { isSaving = false }
    message = nil
    do {
      let saved = try await save(ProfilePatch(trackFrom: selection.description))
      trackFrom = saved.trackFrom
      saves += 1
      return saved
    } catch {
      message = APIError.userMessage(for: error)
      return nil
    }
  }

  /// A fresher profile (a pull, setup's Continue): the saved day follows it; the picker follows
  /// too unless the person moved it.
  public func replace(with profile: ProfileView) {
    let moved = selection.description != (trackFrom ?? suggested.description)
    trackFrom = profile.trackFrom
    if !moved { selection = profile.trackFrom.flatMap(LocalDate.init) ?? suggested }
  }
}
