import SwiftUI

/// A name beside an amount: every account row, total, timeline row and spending line (owner,
/// 9 Dec 2026: "Amounts must never wrap").
///
/// The amount side gets its whole width first and stays on one line; the name takes the rest and
/// wraps under itself. When the name would be left less than `NameAmountLayout.minimumNameShare` of
/// the row (a long figure on a narrow phone, large text), the amount moves under the name instead of
/// squeezing it. At accessibility text sizes it is always under the name.
///
/// `name` is the leading content (several views stack, 2 pt apart: a title and its subtitle). Each
/// view in `amount` is one line of the amount side: a figure per currency, or a short fact under the
/// figure ("2 accounts not counted"). Beside the name the lines are trailing-aligned, the first on
/// the name's first baseline; stacked, they are leading-aligned under it. Use `AmountText` (the
/// app's `MoneyText`) for the figures: one line that never wraps.
public struct NameAmountRow<Name: View, Amount: View>: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  private let spacing: CGFloat
  private let name: Name
  private let amount: Amount

  /// `spacing`: the least room between the name and the amount when they share a line.
  public init(
    spacing: CGFloat = NameAmountLayout.defaultSpacing, @ViewBuilder name: () -> Name, @ViewBuilder amount: () -> Amount
  ) {
    self.spacing = spacing
    self.name = name()
    self.amount = amount()
  }

  public var body: some View {
    NameAmountLayout(spacing: spacing, alwaysStacked: typeSize.isAccessibilitySize) {
      // One subview, whatever the builder holds: the layout's first subview is the name.
      VStack(alignment: .leading, spacing: NameAmountLayout.nameLineSpacing) { name }
      amount
    }
  }
}

/// `NameAmountRow`'s layout. The first subview is the name; every other subview is one line of the
/// amount side, measured and placed at its ideal (one-line) size.
public struct NameAmountLayout: Layout {
  /// Whether the amount shares the name's line or sits under it.
  public enum Arrangement: Sendable, Equatable {
    case beside, stacked
  }

  public static let defaultSpacing: CGFloat = ControlSpacing.medium
  /// The least share of the row the name keeps when it wraps beside the amount. Below it the name
  /// would wrap a word or two per line (or break inside a word) next to a long figure: it reads
  /// better with the amount under it.
  public static let minimumNameShare: CGFloat = 0.4
  /// Between the lines of the amount side.
  public static let lineSpacing: CGFloat = 2
  /// Between the name and the amount when stacked.
  public static let stackedSpacing: CGFloat = ControlSpacing.extraSmall
  /// Between the views of the name (a title and its subtitle).
  public static let nameLineSpacing: CGFloat = 2

  let spacing: CGFloat
  let alwaysStacked: Bool

  public init(spacing: CGFloat = defaultSpacing, alwaysStacked: Bool = false) {
    self.spacing = spacing
    self.alwaysStacked = alwaysStacked
  }

  /// Beside when the row is unbounded (its ideal size), when the name fits on one line next to the
  /// amount, or when the name keeps at least `minimumNameShare` of the row to wrap in; stacked
  /// otherwise, and always when `alwaysStacked` (accessibility text sizes). Widths in points;
  /// `amountWidth` is the widest line of the amount side.
  public static func arrangement(
    width: CGFloat?, nameWidth: CGFloat, amountWidth: CGFloat, spacing: CGFloat, alwaysStacked: Bool
  ) -> Arrangement {
    if alwaysStacked { return .stacked }
    guard let width, width.isFinite else { return .beside }
    if nameWidth + spacing + amountWidth <= width { return .beside }
    return width - spacing - amountWidth >= minimumNameShare * width ? .beside : .stacked
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    plan(width: proposal.width, subviews: subviews).size
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    // The same proposal `sizeThatFits` saw, so the arrangement placed is the one measured.
    let plan = plan(width: proposal.width, subviews: subviews)
    for (subview, placement) in zip(subviews, plan.placements) {
      subview.place(
        at: CGPoint(x: bounds.minX + placement.origin.x, y: bounds.minY + placement.origin.y), anchor: .topLeading,
        proposal: placement.proposal)
    }
  }

  // MARK: Plan

  private struct Placement {
    var origin: CGPoint
    var proposal: ProposedViewSize
  }

  private struct Plan {
    var size: CGSize
    var placements: [Placement]
  }

  private func plan(width proposed: CGFloat?, subviews: Subviews) -> Plan {
    guard let name = subviews.first else { return Plan(size: .zero, placements: []) }
    let lines = Array(subviews.dropFirst())
    let width = proposed.flatMap { $0.isFinite ? max(0, $0) : nil }
    let nameIdeal = name.sizeThatFits(.unspecified)
    guard !lines.isEmpty else {
      let proposal = ProposedViewSize(width: width ?? nameIdeal.width, height: nil)
      let size = name.sizeThatFits(proposal)
      return Plan(
        size: CGSize(width: width ?? size.width, height: size.height),
        placements: [Placement(origin: .zero, proposal: proposal)])
    }
    let lineIdeals = lines.map { $0.sizeThatFits(.unspecified) }
    let amountWidth = lineIdeals.map(\.width).max() ?? 0
    let arrangement = Self.arrangement(
      width: width, nameWidth: nameIdeal.width, amountWidth: amountWidth, spacing: spacing, alwaysStacked: alwaysStacked)
    switch arrangement {
    case .beside:
      return beside(name: name, lines: lines, width: width ?? nameIdeal.width + spacing + amountWidth, amountWidth: amountWidth)
    case .stacked:
      return stacked(
        name: name, lines: lines, lineIdeals: lineIdeals, width: width ?? max(nameIdeal.width, amountWidth))
    }
  }

  /// The name wraps in what the amount leaves; the amount's lines hug the trailing edge, the first
  /// on the name's first baseline.
  private func beside(name: LayoutSubview, lines: [LayoutSubview], width: CGFloat, amountWidth: CGFloat) -> Plan {
    let nameProposal = ProposedViewSize(width: max(0, width - spacing - amountWidth), height: nil)
    let nameDimensions = name.dimensions(in: nameProposal)
    let lineDimensions = lines.map { $0.dimensions(in: .unspecified) }
    let nameBaseline = nameDimensions[VerticalAlignment.firstTextBaseline]
    let lineBaseline = lineDimensions.first?[VerticalAlignment.firstTextBaseline] ?? 0
    let nameTop = max(0, lineBaseline - nameBaseline)
    var placements = [Placement(origin: CGPoint(x: 0, y: nameTop), proposal: nameProposal)]
    var y = max(0, nameBaseline - lineBaseline)
    var amountBottom = y
    for dimensions in lineDimensions {
      placements.append(Placement(origin: CGPoint(x: width - dimensions.width, y: y), proposal: .unspecified))
      amountBottom = y + dimensions.height
      y = amountBottom + Self.lineSpacing
    }
    return Plan(size: CGSize(width: width, height: max(nameTop + nameDimensions.height, amountBottom)), placements: placements)
  }

  /// The name across the whole row, the amount's lines under it, leading. A line wider than the row
  /// (only at the largest text on a narrow phone) is offered the row's width: `AmountText` shrinks
  /// to it rather than wrap or lose digits.
  private func stacked(name: LayoutSubview, lines: [LayoutSubview], lineIdeals: [CGSize], width: CGFloat) -> Plan {
    let nameProposal = ProposedViewSize(width: width, height: nil)
    var placements = [Placement(origin: .zero, proposal: nameProposal)]
    var y = name.sizeThatFits(nameProposal).height + Self.stackedSpacing
    var bottom = y
    for (line, ideal) in zip(lines, lineIdeals) {
      let fits = ideal.width <= width
      let proposal = fits ? ProposedViewSize.unspecified : ProposedViewSize(width: width, height: nil)
      let height = fits ? ideal.height : line.sizeThatFits(proposal).height
      placements.append(Placement(origin: CGPoint(x: 0, y: y), proposal: proposal))
      bottom = y + height
      y = bottom + Self.lineSpacing
    }
    return Plan(size: CGSize(width: width, height: bottom), placements: placements)
  }
}
