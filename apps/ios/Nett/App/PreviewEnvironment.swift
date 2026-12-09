import SwiftUI

extension EnvironmentValues {
  /// Debug preview only (the screen tour, `PreviewRoute.accountEdits`): the account screen opens its
  /// Edit sheet as soon as the account has loaded, scrolled to "Counts toward Safe to spend". False
  /// everywhere else, so the app never opens a sheet by itself.
  @Entry var opensAccountEditForPreview = false
}
