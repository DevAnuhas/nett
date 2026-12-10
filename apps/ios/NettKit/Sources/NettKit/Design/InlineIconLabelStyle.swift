import SwiftUI

/// A label inside a card or a row's own stack: the icon directly beside its words.
///
/// In a list the system's label style moves the icon into the row's icon column, a gutter sized for
/// a row that is one label. A small label above a heading ("Does not add up") then stands a long
/// way from its icon (owner, 9 Dec 2026). The icon keeps to the first line when the words wrap.
public struct InlineIconLabelStyle: LabelStyle {
  public init() {}

  public func makeBody(configuration: Configuration) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.small) {
      configuration.icon
      configuration.title
    }
  }
}

extension LabelStyle where Self == InlineIconLabelStyle {
  /// The icon one small step from its words, never in a list's icon column.
  public static var inlineIcon: InlineIconLabelStyle { InlineIconLabelStyle() }
}
