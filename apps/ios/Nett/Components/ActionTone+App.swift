import NettKit
import SwiftUI

extension View {
  /// The app's action tone (NettKit `ActionTone`): a destructive action's title, icon and spinner
  /// in the system's destructive red together; any other action unchanged (the accent). Put it on
  /// every destructive button outside swipe actions, context menus, dialogs, alerts and menus
  /// (`ButtonSourceScanTests` checks).
  func actionTone(_ role: ButtonRole?) -> some View {
    actionTone(role, destructive: Color.palette.destructive)
  }
}
