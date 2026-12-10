import SwiftUI

/// Children left to right, wrapping onto new lines (chips at any text size). A child wider than
/// the row is offered the row's width and measured there, so a chip whose words wrap gets the
/// height of all its lines (9 Dec 2026: at the largest text, Cash's "Counted 15 days ago" wrapped
/// and its second line was cut off, measured at one line's height).
public struct FlowLayout: Layout {
  public var spacing: CGFloat

  public init(spacing: CGFloat = 6) {
    self.spacing = spacing
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(subviews, width: proposal.width ?? .infinity)
    let width = rows.map(\.width).max() ?? 0
    let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
    return CGSize(width: width, height: height)
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in arrange(subviews, width: bounds.width) {
      var x = bounds.minX
      for item in row.items {
        subviews[item.index].place(
          at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: item.size.width, height: item.size.height))
        x += item.size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Item {
    let index: Int
    let size: CGSize
  }

  private struct Row {
    var items: [Item] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  /// Each child at its one-line size, or, when that is wider than the row, at the row's width with
  /// the height its wrapped lines need.
  private func measure(_ subview: LayoutSubview, width: CGFloat) -> CGSize {
    let ideal = subview.sizeThatFits(.unspecified)
    guard width.isFinite, ideal.width > width else { return ideal }
    let wrapped = subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
    return CGSize(width: min(wrapped.width, width), height: wrapped.height)
  }

  private func arrange(_ subviews: Subviews, width: CGFloat) -> [Row] {
    var rows: [Row] = []
    var current = Row()
    for index in subviews.indices {
      let size = measure(subviews[index], width: width)
      let needed = current.items.isEmpty ? size.width : current.width + spacing + size.width
      if needed > width, !current.items.isEmpty {
        rows.append(current)
        current = Row()
      }
      current.width = current.items.isEmpty ? size.width : current.width + spacing + size.width
      current.height = max(current.height, size.height)
      current.items.append(Item(index: index, size: size))
    }
    if !current.items.isEmpty { rows.append(current) }
    return rows
  }
}
