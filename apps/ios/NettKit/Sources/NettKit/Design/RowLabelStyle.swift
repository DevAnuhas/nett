import SwiftUI

/// A navigation row's icon and title. At every size up to the largest standard one they are laid
/// out as the system lays out a list's labels. At accessibility sizes the icon goes above the
/// title, which then has the row's whole width: beside the icon column, a one-word title had so
/// little room that it broke mid-word ("Spend-ing", "Set-tings"; simulator screenshots, 10 Dec
/// 2026), as the Timeline's titles and Home's account names did before they stacked the same way.
public struct RowLabelStyle: LabelStyle {
  public init() {}

  public func makeBody(configuration: Configuration) -> some View {
    StackedAtAccessibilitySizes(configuration: configuration)
  }

  /// Reads the text size in a view, where the environment is always available.
  private struct StackedAtAccessibilitySizes: View {
    let configuration: LabelStyleConfiguration
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 6) {
          configuration.icon
          configuration.title
        }
      } else {
        // The system's own label style for this place (a list row's icon column).
        Label(configuration)
      }
    }
  }
}

extension LabelStyle where Self == RowLabelStyle {
  /// A row's icon beside its title, or above it at accessibility sizes.
  public static var row: RowLabelStyle { RowLabelStyle() }
}
