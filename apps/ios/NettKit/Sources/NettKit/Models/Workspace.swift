import Foundation

// Start over (docs/ios/API.md "Start over"): the app API's GET /v1/workspace and
// POST /v1/workspace/reset, over the web's own reset (packages/app-api/src/workspace.ts).

/// `GET /v1/workspace`: what Start over deletes and keeps, in the web's words, and the days its
/// picker needs.
public struct WorkspaceView: Codable, Hashable, Sendable {
  /// One line of the web's Start over lists, with the rows stored behind it today (a size, not a
  /// count of things: one payment is several rows).
  public struct Line: Codable, Hashable, Sendable, Identifiable {
    public var label: String
    public var rows: Int

    public init(label: String, rows: Int) {
      self.label = label
      self.rows = rows
    }

    public var id: String { label }
  }

  /// One line of what Start over keeps: the label only. The kept tables are mostly request counters
  /// and the activity log, whose rows would mean nothing to a person (review-32).
  public struct KeptLine: Codable, Hashable, Sendable, Identifiable {
    public var label: String

    public init(label: String) {
      self.label = label
    }

    public var id: String { label }
  }

  /// What Start over deletes, in the web's order.
  public var deletes: [Line]
  /// What it keeps, in the web's order.
  public var keeps: [KeptLine]
  /// The first day Nett counts now (YYYY-MM-DD; nil: everything counts).
  public var trackFrom: String?
  /// The first of this month in the owner's time zone: where the picker starts, as on the web.
  public var defaultTrackFrom: String
  /// Today in the owner's time zone: the latest day the reset takes.
  public var today: String
  /// What to type to confirm ("start over").
  public var phrase: String
  /// The demo cannot start over.
  public var isDemo: Bool

  public init(
    deletes: [Line], keeps: [KeptLine], trackFrom: String?, defaultTrackFrom: String, today: String, phrase: String,
    isDemo: Bool
  ) {
    self.deletes = deletes
    self.keeps = keeps
    self.trackFrom = trackFrom
    self.defaultTrackFrom = defaultTrackFrom
    self.today = today
    self.phrase = phrase
    self.isDemo = isDemo
  }
}

/// `POST /v1/workspace/reset`: the first day Nett counts afterwards, and what was typed.
public struct ResetWorkspaceInput: Codable, Hashable, Sendable {
  /// YYYY-MM-DD, today or earlier in the owner's time zone.
  public var trackFrom: String
  /// Checked by the server with the web's rule (case and spacing forgiven).
  public var confirmation: String

  public init(trackFrom: String, confirmation: String) {
    self.trackFrom = trackFrom
    self.confirmation = confirmation
  }
}

/// What a reset did (`ResetWorkspaceResult` in contracts.ts).
public struct ResetWorkspaceResult: Codable, Hashable, Sendable {
  public var trackFrom: String
  /// Rows deleted per table (the system places and categories come back, as for a new owner).
  public var deleted: [String: Int]
  public var deletedTotal: Int

  public init(trackFrom: String, deleted: [String: Int], deletedTotal: Int) {
    self.trackFrom = trackFrom
    self.deleted = deleted
    self.deletedTotal = deletedTotal
  }
}
