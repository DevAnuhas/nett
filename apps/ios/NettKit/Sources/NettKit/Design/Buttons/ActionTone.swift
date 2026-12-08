import SwiftUI

/// How an action's title, icon and spinner are coloured. The owner's rule (approved 4 Dec 2026):
/// whenever an action's label is red, its icon is the same red, never the mint accent beside red
/// text. iOS draws a destructive button's title red, but in a list it tints the row's icon (and a
/// spinner) with the app's accent, so a destructive row showed red words next to a mint symbol.
///
/// `.destructive` gives title, icon and spinner one colour together (`foregroundStyle`, `tint`
/// and the list's own item tint), so they also stay matched when disabled. `.standard` leaves the
/// action as it is: the accent, as "Change category" is. Native containers that already colour a
/// destructive action as one (swipe actions, context menus, confirmation dialogs, alerts, menus)
/// keep the system's styling.
public enum ActionTone: Equatable, Sendable {
  case standard
  case destructive

  /// The tone of a button with this role.
  public init(role: ButtonRole?) {
    self = role == .destructive ? .destructive : .standard
  }
}

extension View {
  /// Colours a destructive action's title, icon and spinner as one, in `destructive` (the app
  /// passes the system's destructive red, the colour iOS gives the title). A standard action is
  /// left exactly as it is. Geometry never changes: only colours are set.
  public func actionTone(_ role: ButtonRole?, destructive: Color) -> some View {
    modifier(ActionToneModifier(tone: ActionTone(role: role), destructive: destructive))
  }
}

struct ActionToneModifier: ViewModifier {
  let tone: ActionTone
  let destructive: Color

  @ViewBuilder
  func body(content: Content) -> some View {
    switch tone {
    case .standard:
      content
    case .destructive:
      content.foregroundStyle(destructive).tint(destructive).listItemTint(destructive)
    }
  }
}
