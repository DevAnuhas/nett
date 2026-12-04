// Widget extension entry point: Safe to spend on the Home Screen and the Lock Screen, with the
// Count cash button in the medium size (docs/ios/ARCHITECTURE.md §6, owner decision D1).
import SwiftUI
import WidgetKit

@main
struct NettWidgetsBundle: WidgetBundle {
  var body: some Widget {
    SafeToSpendWidget()
  }
}
