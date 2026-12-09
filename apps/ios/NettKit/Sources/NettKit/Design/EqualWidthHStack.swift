import SwiftUI

/// Children side by side in equal shares of the row, as setup's four step segments are.
///
/// Its ideal width is what the widest child needs, times the number of children: inside a
/// `ViewThatFits` it is chosen only when every child gets its whole one-line width from an equal
/// share, so no label is cut or shrunk (UX audit, 9 Dec 2026: "Statem…" at large text or on a narrow phone).
/// Given a width, it fills it and splits it equally.
public struct EqualWidthHStack: Layout {
  let spacing: CGFloat

  public init(spacing: CGFloat = ControlSpacing.medium) {
    self.spacing = spacing
  }

  /// The ideal width for children whose ideal widths are `widths`: the widest, as many times as
  /// there are children, with `spacing` between them. Pure.
  public static func idealWidth(of widths: [CGFloat], spacing: CGFloat) -> CGFloat {
    guard let widest = widths.max() else { return 0 }
    return widest * CGFloat(widths.count) + spacing * CGFloat(widths.count - 1)
  }

  /// Each child's share of `width`.
  public static func share(of width: CGFloat, count: Int, spacing: CGFloat) -> CGFloat {
    guard count > 0 else { return 0 }
    return max((width - spacing * CGFloat(count - 1)) / CGFloat(count), 0)
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard !subviews.isEmpty else { return .zero }
    let width: CGFloat
    if let proposed = proposal.width, proposed.isFinite {
      width = proposed
    } else {
      width = Self.idealWidth(of: subviews.map { $0.sizeThatFits(.unspecified).width }, spacing: spacing)
    }
    let share = Self.share(of: width, count: subviews.count, spacing: spacing)
    let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: share, height: nil)).height }.max() ?? 0
    return CGSize(width: width, height: height)
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let share = Self.share(of: bounds.width, count: subviews.count, spacing: spacing)
    var x = bounds.minX
    for subview in subviews {
      subview.place(
        at: CGPoint(x: x, y: bounds.minY), anchor: .topLeading,
        proposal: ProposedViewSize(width: share, height: bounds.height))
      x += share + spacing
    }
  }
}
