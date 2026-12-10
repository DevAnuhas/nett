import SwiftUI
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026, from his phone: a Home row drew "Rs" on one line and "580,546.36" on the next,
/// and long account names wrapped badly. A name beside an amount keeps the amount whole on one line
/// and lets the name wrap in the rest; when the name would be squeezed, the amount goes under it.
///
/// Rendered on macOS (`Rendered`), with the name in blue and the amount in red, so where each one's
/// ink lies shows how they were laid out. macOS ignores `dynamicTypeSize` for text styles, so large
/// text is drawn with explicit sizes: 17 pt (iOS body) and 53 pt (body at the largest accessibility
/// size), as `PrimaryButtonGeometryTests` does. Synthetic names and amounts only.
@MainActor
@Suite("Design: a name beside an amount keeps the amount whole")
struct NameAmountRowTests {
  static let blue: UInt32 = 0x0000FF
  static let red: UInt32 = 0xFF0000
  static let green: UInt32 = 0x00AA00
  static let body: CGFloat = 17
  static let accessibility5: CGFloat = 53
  static let longName = "Combank Savings Account With A Long Name"
  /// −Rs 12,345,678.90
  static let large = Money(minor: -1_234_567_890, currency: "LKR")
  /// How far two measurements of the same ink may differ: text drawn at another sub-pixel offset
  /// can gain or lose a pixel of pure colour at each edge. A dropped digit or an ellipsis costs
  /// several points, and a 5% shrink of a 150 pt figure 7 pt.
  static let inkTolerance: CGFloat = 1

  static func amount(_ money: Money, size: CGFloat) -> some View {
    AmountText(money).font(.system(size: size, weight: .semibold)).foregroundStyle(Color(rgb: Self.red))
  }

  static func row(_ name: String, _ money: Money, size: CGFloat) -> some View {
    NameAmountRow {
      Text(name).font(.system(size: size, weight: .medium)).foregroundStyle(Color(rgb: Self.blue))
    } amount: {
      Self.amount(money, size: size)
    }
    .background(Color.white)
  }

  /// The amount on its own: its one-line size, and where its ink lies in it.
  static func alone(_ money: Money, size: CGFloat) throws -> (size: CGSize, ink: CGRect) {
    let image = try Rendered(Self.amount(money, size: size).background(Color.white))
    return (image.size, try #require(image.ink(of: Self.red)))
  }

  // MARK: Rendered

  @Test("at 320 pt a long name wraps beside −Rs 12,345,678.90, which stays whole on one line")
  func longNameBeside() throws {
    let amount = try Self.alone(Self.large, size: Self.body)
    let width: CGFloat = 320
    try #require(
      width - NameAmountLayout.defaultSpacing - amount.size.width >= NameAmountLayout.minimumNameShare * width,
      "the premise: the name keeps its share of the row beside the amount")
    let row = try Rendered(Self.row(Self.longName, Self.large, size: Self.body), width: width)
    try RenderArchive.save(
      Self.row(Self.longName, Self.large, size: Self.body), name: "name-amount-320", scheme: .light, width: width)
    let name = try #require(row.ink(of: Self.blue))
    let figure = try #require(row.ink(of: Self.red))
    #expect(row.size.width == width)
    #expect(figure.height < amount.size.height, "the amount is drawn on one line")
    #expect(abs(figure.width - amount.ink.width) <= Self.inkTolerance, "every digit is drawn, at full size")
    #expect(name.height > amount.size.height, "the name wraps onto more lines")
    #expect(figure.minX > name.maxX, "the amount is beside the name")
    #expect(figure.minY < amount.size.height, "on the name's first line")
    let trailingBearing = amount.size.width - amount.ink.maxX
    #expect(abs(figure.maxX - (width - trailingBearing)) <= Self.inkTolerance, "against the trailing edge")
  }

  @Test("when the name would keep less than its share, the amount goes under it, whole")
  func stacksRatherThanSqueezes() throws {
    let amount = try Self.alone(Self.large, size: Self.body)
    // Beside the amount the name would keep 30% of the row: under the 40% it needs.
    let width = ((amount.size.width + NameAmountLayout.defaultSpacing) / 0.7).rounded(.up)
    let row = try Rendered(Self.row(Self.longName, Self.large, size: Self.body), width: width)
    try RenderArchive.save(
      Self.row(Self.longName, Self.large, size: Self.body), name: "name-amount-stacked", scheme: .light, width: width)
    let name = try #require(row.ink(of: Self.blue))
    let figure = try #require(row.ink(of: Self.red))
    #expect(row.size.width == width)
    #expect(figure.minY > name.maxY, "the amount is under the name")
    #expect(figure.height < amount.size.height, "on one line")
    #expect(abs(figure.width - amount.ink.width) <= Self.inkTolerance, "every digit, at full size: not truncated")
    #expect(abs(figure.minX - amount.ink.minX) <= Self.inkTolerance, "leading, under the name")
  }

  @Test("at the largest text on a 320 pt phone the figure is wider than the row: under the name, shrunk whole")
  func largestTextOnANarrowPhone() throws {
    let amount = try Self.alone(Self.large, size: Self.accessibility5)
    let width: CGFloat = 320
    try #require(amount.size.width > width, "the premise: the figure alone is wider than the row")
    let row = try Rendered(Self.row(Self.longName, Self.large, size: Self.accessibility5), width: width)
    try RenderArchive.save(
      Self.row(Self.longName, Self.large, size: Self.accessibility5), name: "name-amount-320-largest", scheme: .light,
      width: width)
    let name = try #require(row.ink(of: Self.blue))
    let figure = try #require(row.ink(of: Self.red))
    #expect(row.size.width == width)
    #expect(figure.minY > name.maxY, "under the name")
    #expect(figure.maxX <= width, "inside the row")
    #expect(figure.height < amount.ink.height, "smaller glyphs: it shrank")
    #expect(figure.height < amount.size.height, "on one line")
    // Shrunk evenly, so it keeps its proportions: a truncated figure ("−Rs 12,345,6…") would not.
    let ratio = figure.width / figure.height
    let whole = amount.ink.width / amount.ink.height
    #expect(abs(ratio - whole) / whole < 0.05, "ratio \(ratio), whole \(whole)")
  }

  @Test("at accessibility text sizes the amount is under the name, even when both would fit on a line")
  func accessibilitySizesStack() throws {
    let cash = Money(minor: 450_000, currency: "LKR")
    let standard = try Rendered(Self.row("Cash", cash, size: Self.body), width: 320)
    let standardName = try #require(standard.ink(of: Self.blue))
    let standardFigure = try #require(standard.ink(of: Self.red))
    #expect(standardFigure.minX > standardName.maxX && standardFigure.minY < standardName.maxY, "beside by default")
    for size in [DynamicTypeSize.accessibility1, .accessibility5] {
      let large = try Rendered(Self.row("Cash", cash, size: Self.body).environment(\.dynamicTypeSize, size), width: 320)
      let name = try #require(large.ink(of: Self.blue))
      let figure = try #require(large.ink(of: Self.red))
      #expect(figure.minY > name.maxY, "\(size): under the name")
    }
  }

  @Test("several lines on the amount side: each whole, trailing, the first on the name's baseline")
  func severalLines() throws {
    // Capitals and an amount without a comma: their ink ends on the baseline, so the two bottoms
    // meet only if the baselines do. The amount is larger, as a total in a header can be.
    let view = NameAmountRow {
      Text("SAMPLE WALLET").font(.system(size: Self.body, weight: .medium)).foregroundStyle(Color(rgb: Self.blue))
    } amount: {
      AmountText(Money(minor: 45_000, currency: "LKR")).font(.system(size: 28)).foregroundStyle(Color(rgb: Self.red))
      AmountText(Money(minor: 350, currency: "USD")).font(.system(size: 28)).foregroundStyle(Color(rgb: Self.green))
    }
    .background(Color.white)
    let row = try Rendered(view, width: 320)
    let name = try #require(row.ink(of: Self.blue))
    let first = try #require(row.ink(of: Self.red))
    let second = try #require(row.ink(of: Self.green))
    #expect(first.minX > name.maxX, "beside the name")
    #expect(abs(first.maxY - name.maxY) <= 0.75, "on the name's baseline: \(first.maxY) vs \(name.maxY)")
    #expect(second.minY > first.maxY, "the second line under the first")
    #expect(abs(first.maxX - second.maxX) <= Self.inkTolerance, "both against the trailing edge")
  }

  @Test("unbounded (its ideal size), the row is one line: the name, the spacing and the amount")
  func idealSize() throws {
    let cash = Money(minor: 450_000, currency: "LKR")
    let name = try Rendered(Text("Cash").font(.system(size: Self.body, weight: .medium)))
    let amount = try Self.alone(cash, size: Self.body)
    let row = try Rendered(Self.row("Cash", cash, size: Self.body))
    #expect(abs(row.size.width - (name.size.width + NameAmountLayout.defaultSpacing + amount.size.width)) <= 0.5)
    #expect(abs(row.size.height - max(name.size.height, amount.size.height)) <= 0.5)
  }

  @Test("with nothing on the amount side, the row is its name across the whole width")
  func nameOnly() throws {
    let amounts: [Money] = []
    let font = Font.system(size: Self.body)
    let row = try Rendered(
      NameAmountRow {
        Text(Self.longName).font(font)
      } amount: {
        ForEach(amounts, id: \.currency) { AmountText($0) }
      },
      width: 200)
    let text = try Rendered(Text(Self.longName).font(font), width: 200)
    #expect(row.size == CGSize(width: 200, height: text.size.height))
  }

  // MARK: The rule

  @Test(
    "beside when unbounded, when both fit on a line, or when the name keeps 40% of the row; else stacked",
    arguments: [
      ArrangementCase(width: nil, name: 300, amount: 150, expected: .beside, why: "ideal size"),
      ArrangementCase(width: CGFloat.infinity, name: 300, amount: 150, expected: .beside, why: "unbounded"),
      ArrangementCase(width: 300, name: 100, amount: 100, expected: .beside, why: "one line each"),
      ArrangementCase(width: 320, name: 340, amount: 150, expected: .beside, why: "the name wraps in 162 of 320"),
      ArrangementCase(width: 100, name: 300, amount: 52, expected: .beside, why: "exactly 40% left"),
      ArrangementCase(width: 100, name: 300, amount: 53, expected: .stacked, why: "just under 40% left"),
      ArrangementCase(width: 226, name: 340, amount: 150, expected: .stacked, why: "68 of 226 left"),
      ArrangementCase(width: 320, name: 10, amount: 470, expected: .stacked, why: "the amount is wider than the row"),
      ArrangementCase(width: 0, name: 10, amount: 10, expected: .stacked, why: "no room at all"),
      ArrangementCase(width: 1_000, name: 10, amount: 10, alwaysStacked: true, expected: .stacked, why: "accessibility sizes"),
      ArrangementCase(
        width: nil, name: 10, amount: 10, alwaysStacked: true, expected: .stacked, why: "accessibility sizes, ideal"),
    ])
  func arrangement(_ rule: ArrangementCase) {
    let arrangement = NameAmountLayout.arrangement(
      width: rule.width, nameWidth: rule.name, amountWidth: rule.amount, spacing: 8, alwaysStacked: rule.alwaysStacked)
    #expect(arrangement == rule.expected)
  }

  @Test("the defaults: a medium step apart, the name keeps 40% of the row")
  func defaults() {
    #expect(NameAmountLayout.defaultSpacing == ControlSpacing.medium)
    #expect(NameAmountLayout.minimumNameShare == 0.4)
  }
}

/// One case of `NameAmountLayout.arrangement`, widths in points, 8 pt spacing.
struct ArrangementCase: Sendable, CustomTestStringConvertible {
  var width: CGFloat?
  var name: CGFloat
  var amount: CGFloat
  var alwaysStacked = false
  var expected: NameAmountLayout.Arrangement
  var why: String

  var testDescription: String { why }
}

extension Rendered {
  /// The bounding box, in points, of the pixels close to `color`: where text drawn in it has ink.
  /// Nil when nothing is drawn in it.
  func ink(of color: UInt32, tolerance: UInt32 = 24) -> CGRect? {
    let found = points(of: color, in: CGRect(origin: .zero, size: size), tolerance: tolerance)
    guard let first = found.first else { return nil }
    var (minX, maxX, minY, maxY) = (first.x, first.x, first.y, first.y)
    for point in found.dropFirst() {
      minX = min(minX, point.x)
      maxX = max(maxX, point.x)
      minY = min(minY, point.y)
      maxY = max(maxY, point.y)
    }
    // Pixel centres: widen by half a pixel on each side to cover the pixels themselves.
    let half = 0.5 / Self.scale
    return CGRect(x: minX - half, y: minY - half, width: maxX - minX + 2 * half, height: maxY - minY + 2 * half)
  }
}
