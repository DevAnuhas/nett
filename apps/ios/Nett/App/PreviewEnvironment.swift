import NettKit
import SwiftUI

extension EnvironmentValues {
  /// Debug preview only (the screen tour, `PreviewRoute.accountEdits`): the account screen opens its
  /// Edit sheet as soon as the account has loaded, scrolled to "Counts toward Safe to spend". False
  /// everywhere else, so the app never opens a sheet by itself.
  @Entry var opensAccountEditForPreview = false

  /// Debug preview only (the screen tour, `PreviewRoute.reveals`): the row a screen scrolls to once it
  /// has loaded, and which end of it shows. Nil everywhere else, so no screen scrolls by itself.
  @Entry var previewReveal: PreviewRoute.Reveal? = nil
}
