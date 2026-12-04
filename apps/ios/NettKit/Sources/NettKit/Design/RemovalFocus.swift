/// Where VoiceOver focus goes once an item leaves a list (owner decision, 4 Dec 2026: standard
/// accessibility practice, as on the web): the item that now stands in its place, the next one;
/// when it was the last, the list's section heading. Focus is never left on nothing, which would
/// send VoiceOver back to the top of the screen.
public enum RemovalFocus<ID: Hashable & Sendable>: Hashable, Sendable {
  case item(ID)
  case heading

  /// Where focus goes after removing `id` from `ids`: the list as shown, in order, before the
  /// removal. An id that is not in the list leaves focus on the heading.
  public static func after(removing id: ID, from ids: [ID]) -> RemovalFocus {
    guard let index = ids.firstIndex(of: id), index + 1 < ids.count else { return .heading }
    return .item(ids[index + 1])
  }
}

/// A request to move focus, numbered so the same target asked twice still moves it (a view applies
/// it on change).
public struct FocusRequest<Target: Hashable & Sendable>: Hashable, Sendable {
  public let target: Target
  public let serial: Int

  public init(_ target: Target, serial: Int) {
    self.target = target
    self.serial = serial
  }
}
