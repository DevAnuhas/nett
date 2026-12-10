import SwiftUI

/// A secondary action with a defined contrast surface, sized around its label.
public struct SecondaryButtonStyle: ButtonStyle {
  public let fill: Color
  public let border: Color
  public let destructive: Color

  @Environment(\.isEnabled) private var isEnabled
  @Environment(\.buttonWork) private var work
  @Environment(\.controlSize) private var controlSize

  public init(fill: Color, border: Color, destructive: Color) {
    self.fill = fill
    self.border = border
    self.destructive = destructive
  }

  public func makeBody(configuration: Configuration) -> some View {
    let height = PrimaryButtonMetrics.minHeight(controlSize)
    let shape = RoundedRectangle(cornerRadius: height / 2, style: .continuous)
    let enabled = isEnabled || work != .idle
    let isDestructive = configuration.role == .destructive
    let foreground: AnyShapeStyle =
      if !enabled { AnyShapeStyle(.secondary) }
      else if isDestructive { AnyShapeStyle(destructive) }
      else { AnyShapeStyle(.tint) }
    let label = configuration.label
      .font(.subheadline.weight(.semibold))
      .multilineTextAlignment(.center)
      .foregroundStyle(foreground)
      .padding(.horizontal, ControlSpacing.large)
      .padding(.vertical, ControlSpacing.medium)
      .frame(minWidth: ControlSpacing.minimumTarget, minHeight: height)
      // The whole pill keeps the height its label needs. Fixing only the label left the padded
      // frame free to shrink to `height` when a stack offered less: a wrapped label then ran
      // edge to edge in a one-line pill.
      .fixedSize(horizontal: false, vertical: true)
      .background(fill, in: shape)
      .overlay {
        shape.strokeBorder(
          configuration.isPressed ? foreground : AnyShapeStyle(border),
          lineWidth: configuration.isPressed ? 2 : 1
        )
        .allowsHitTesting(false)
      }
      .contentShape(shape)
    if isDestructive && enabled {
      label.tint(destructive)
    } else {
      label
    }
  }
}
