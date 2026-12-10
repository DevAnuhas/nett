import SwiftUI

extension EnvironmentValues {
  /// Debug preview only (the screen tour, `PreviewRoute.accountEdits`): the account screen opens its
  /// Edit sheet as soon as the account has loaded, scrolled to "Counts toward Safe to spend". False
  /// everywhere else, so the app never opens a sheet by itself.
  @Entry var opensAccountEditForPreview = false

  /// Debug preview only (the screen tour, `PreviewRoute.reveals`): the anchor of the row a screen
  /// scrolls to the top once it has loaded. Nil everywhere else, so no screen scrolls by itself.
  @Entry var previewRevealAnchor: String? = nil
}
