import Foundation

/// A Timeline opened from a place: one account, person or category (Account detail "See all in
/// Timeline", Person "See all", a Spending or This-cycle category row). The name is carried so the
/// filter chip can say what the rows are narrowed to before anything loads.
public struct TimelineScope: Hashable, Sendable {
  public enum Kind: Hashable, Sendable {
    case account, person, category
  }

  public var kind: Kind
  public var id: String
  public var name: String

  public init(_ kind: Kind, id: String, name: String) {
    self.kind = kind
    self.id = id
    self.name = name
  }

  /// The timeline filters this scope starts with.
  public var filters: TimelineModel.Filters {
    switch kind {
    case .account: TimelineModel.Filters(accountId: id)
    case .person: TimelineModel.Filters(personId: id)
    case .category: TimelineModel.Filters(categoryId: id)
    }
  }
}

/// A visible, clearable filter above the timeline's rows ("Account: ComBank savings", "1–30 Nov").
public struct TimelineFilterChip: Hashable, Sendable, Identifiable {
  public enum Field: Hashable, Sendable {
    case account, person, category, state, kind, dates
  }

  public var field: Field
  public var label: String
  /// What VoiceOver says instead of `label`, when the label does not read well ("dates 1 to 30 Nov").
  public var spoken: String? = nil
  public var id: Field { field }

  /// VoiceOver: "Filtered by Account: ComBank savings", "Filtered by dates 1 to 30 Nov".
  public var accessibilityLabel: String { "Filtered by \(spoken ?? label)" }
}
