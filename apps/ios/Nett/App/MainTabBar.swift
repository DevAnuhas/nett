import NettKit
import SwiftUI

/// The owner's navigation (UI3) as the app draws it: NettKit's tab row on Liquid Glass, in the
/// palette's colours, wired to the router. Every size and the touch handling are the kit's
/// (`MainTabBarRow`, `MainTabBarLayout`), where they are rendered and measured by tests.
struct MainTabBar: View {
  let router: Router
  let questionsBadge: Int

  var body: some View {
    MainTabBarRow(
      selection: router.tab, questionsBadge: questionsBadge, colors: .app,
      surface: { content, part in
        switch part {
        // The capsule under the finger is the pill's response to a touch; Add is a button and
        // takes the glass's own.
        case .tabs: AnyView(content.glassEffect(.regular, in: part.shape))
        case .add: AnyView(content.glassEffect(.regular.interactive(), in: part.shape))
        }
      },
      select: router.select, add: router.showAdd)
  }
}

extension MainTabBarRow.Colors {
  /// The selected tab and Add in the accent, the rest in the text colour, the selected tab on the
  /// system's tertiary fill.
  static let app = MainTabBarRow.Colors(
    accent: Color.palette.accent, onAccent: Color.palette.onAccent, text: Color.palette.textPrimary,
    selection: Color(uiColor: .tertiarySystemFill))
}
