/// What the bar above a form's keyboard offers (owner, 9 Dec 2026: Add account's number pads have no
/// return key, so once one was up nothing put it away): Next while another of the form's fields
/// follows the focused one, Done on the last. The app draws it (`keyboardFieldBar` in
/// `Nett/Components/KeyboardFieldBar.swift`); this decides which. Pure.
public enum KeyboardBarAction<Field: Hashable>: Hashable {
  /// Moves focus to this field, the one after the focused field.
  case next(Field)
  /// Puts the keyboard away.
  case done

  /// `order` is the form's fields as shown, in the order Next walks them. Next goes to the field
  /// after `focused`; Done when `focused` is the last, is not one of `order` (Done always works,
  /// Next never points at a field that is not there), or nothing is focused.
  public init(focused: Field?, order: [Field]) {
    if let focused, let index = order.firstIndex(of: focused), index + 1 < order.count {
      self = .next(order[index + 1])
    } else {
      self = .done
    }
  }
}
