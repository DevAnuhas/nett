import NettKit
import SwiftUI

/// Small drawings of the Shortcuts screens each guide line happens on (drawn here, not Apple
/// screenshots; the web's automation-sketch.tsx draws the same). The one thing to tap or turn on is
/// filled with the accent. Decoration: the words carry the steps, so VoiceOver skips it.
struct AutomationSketchView: View {
  let sketch: AutomationSketch
  @ScaledMetric(relativeTo: .body) private var width: CGFloat = 72

  var body: some View {
    Canvas { context, size in
      let painter = SketchPainter(context: context, scale: size.width / 72)
      painter.frame()
      painter.draw(sketch)
    }
    .frame(width: width, height: width * 56 / 72)
    .accessibilityHidden(true)
  }
}

/// Draws in the web sketch's 72 × 56 coordinates, scaled to the view.
private struct SketchPainter {
  let context: GraphicsContext
  let scale: CGFloat

  private let bar = Color.palette.border
  private let label = Color.palette.textMuted
  private let pick = Color.palette.accent
  private let onPick = Color.palette.onAccent
  private let card = Color.palette.card
  private let muted = Color.palette.raised

  private func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
    CGRect(x: x * scale, y: y * scale, width: w * scale, height: h * scale)
  }

  private func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, radius: CGFloat, _ color: Color) {
    context.fill(Path(roundedRect: rect(x, y, w, h), cornerRadius: radius * scale), with: .color(color))
  }

  private func circle(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat, _ color: Color) {
    context.fill(Path(ellipseIn: rect(cx - r, cy - r, r * 2, r * 2)), with: .color(color))
  }

  private func stroke(_ points: [(CGFloat, CGFloat)], _ color: Color, width: CGFloat = 1.4) {
    var path = Path()
    for (index, point) in points.enumerated() {
      let p = CGPoint(x: point.0 * scale, y: point.1 * scale)
      if index == 0 { path.move(to: p) } else { path.addLine(to: p) }
    }
    context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width * scale, lineCap: .round, lineJoin: .round))
  }

  /// A switch: on is accent with the knob right, off is grey with the knob left.
  private func toggle(_ x: CGFloat, _ y: CGFloat, on: Bool) {
    box(x, y, 16, 9, radius: 4.5, on ? pick : bar)
    circle(on ? x + 11.5 : x + 4.5, y + 4.5, 3.4, card)
  }

  /// The Message trigger's speech bubble.
  private func bubble(_ x: CGFloat, _ y: CGFloat, _ color: Color) {
    box(x, y, 11, 7, radius: 2, color)
    var tail = Path()
    tail.move(to: CGPoint(x: (x + 3) * scale, y: (y + 7) * scale))
    tail.addLine(to: CGPoint(x: (x + 2) * scale, y: (y + 9) * scale))
    tail.addLine(to: CGPoint(x: (x + 6) * scale, y: (y + 7) * scale))
    context.fill(tail, with: .color(color))
  }

  private func word(_ text: String, at x: CGFloat, _ y: CGFloat) {
    context.draw(
      Text(text).font(.caption2.weight(.semibold)).foregroundStyle(onPick),
      at: CGPoint(x: x * scale, y: y * scale))
  }

  func frame() {
    let outline = Path(roundedRect: rect(0.5, 0.5, 71, 55), cornerRadius: 9 * scale)
    context.fill(outline, with: .color(card))
    context.stroke(outline, with: .color(bar), lineWidth: max(1, scale))
  }

  func draw(_ sketch: AutomationSketch) {
    switch sketch {
    case .library:
      box(8, 7, 24, 4.5, radius: 2.25, label)
      box(7, 15, 27, 16, radius: 4, bar)
      box(38, 15, 27, 16, radius: 4, pick)
      word("nett", at: 51.5, 23)
      box(7, 35, 27, 14, radius: 4, bar)
      box(38, 35, 27, 14, radius: 4, bar)
    case .trigger:
      box(6, 9, 60, 17, radius: 4, muted)
      bubble(10, 13.5, label)
      box(25, 13, 26, 3.5, radius: 1.75, label)
      box(25, 19, 18, 3.5, radius: 1.75, bar)
      circle(58.5, 17.5, 5.5, pick)
      stroke([(57.3, 15.2), (59.7, 17.5), (57.3, 19.8)], onPick)
      box(6, 31, 60, 9, radius: 3, bar)
      box(6, 44, 44, 7, radius: 3, bar)
    case .switches:
      box(8, 13, 26, 4, radius: 2, label)
      toggle(48, 10.5, on: true)
      box(8, 22.5, 56, 0.8, radius: 0, bar)
      box(8, 30, 32, 4, radius: 2, label)
      toggle(48, 27.5, on: false)
      box(8, 41, 40, 4, radius: 2, bar)
    case .locked:
      box(21, 9, 11, 9, radius: 2, label)
      stroke([(23.5, 9), (23.5, 6.8), (26.5, 4), (29.5, 6.8), (29.5, 9)], label)
      box(8, 27, 34, 4, radius: 2, label)
      toggle(48, 24.5, on: true)
      box(8, 38, 56, 0.8, radius: 0, bar)
      box(8, 44, 28, 4, radius: 2, bar)
    case .back:
      circle(13, 12, 5.5, pick)
      stroke([(14.2, 9.7), (11.8, 12), (14.2, 14.3)], onPick)
      box(24, 10, 20, 4, radius: 2, label)
      box(6, 24, 60, 12, radius: 4, muted)
      bubble(10, 26.5, label)
      box(25, 28.5, 30, 3.5, radius: 1.75, bar)
      box(6, 41, 60, 8, radius: 3, bar)
    case .automation:
      box(8, 9, 30, 5, radius: 2.5, label)
      circle(58, 11.5, 7, pick)
      stroke([(58, 8), (58, 15)], onPick, width: 1.6)
      stroke([(54.5, 11.5), (61.5, 11.5)], onPick, width: 1.6)
      box(8, 24, 56, 8, radius: 3, bar)
      box(8, 36, 40, 8, radius: 3, bar)
    case .message:
      box(8, 7, 56, 9, radius: 3, bar)
      box(6, 20, 60, 13, radius: 4, pick)
      bubble(10, 23.5, onPick)
      box(27, 25, 26, 3.5, radius: 1.75, onPick)
      box(8, 38, 56, 9, radius: 3, bar)
    case .immediately:
      box(46, 7, 18, 7, radius: 3.5, pick)
      box(8, 8.5, 22, 4, radius: 2, label)
      circle(13, 27, 4.5, pick)
      circle(13, 27, 1.8, onPick)
      box(22, 25, 34, 4, radius: 2, label)
      circle(13, 41, 4, bar)
      box(22, 39, 28, 4, radius: 2, bar)
    case .action:
      box(6, 8, 60, 10, radius: 3, muted)
      bubble(10, 9.5, label)
      box(25, 11, 28, 3.5, radius: 1.75, bar)
      box(6, 24, 60, 14, radius: 4, pick)
      word("Save to nett", at: 36, 31)
      box(6, 43, 44, 7, radius: 3, bar)
    }
  }
}

#Preview("Sketches") {
  VStack(spacing: 12) {
    ForEach(AutomationSketch.allCases, id: \.self) { AutomationSketchView(sketch: $0) }
  }
  .padding()
}
#Preview("Sketches, dark") {
  HStack { ForEach(AutomationSketch.allCases, id: \.self) { AutomationSketchView(sketch: $0) } }
    .padding().preferredColorScheme(.dark)
}
#Preview("Sketches, large text") {
  VStack { ForEach(AutomationSketch.allCases, id: \.self) { AutomationSketchView(sketch: $0) } }
    .dynamicTypeSize(.accessibility3)
}
