import SwiftUI

/// The one primary button of a screen (trust rule 4): a filled accent shape with its label, icon
/// and spinner in the on-accent colour, in light and dark mode.
///
/// Why not `.borderedProminent`: on iOS it draws its label white whatever the tint, which is 1.5:1
/// on the dark-mode mint. Overriding the label colour inside it can't be checked here (the macOS
/// `.borderedProminent` picks its own label colour and changes the fill), while this style is
/// drawn from SwiftUI shapes, so the Mac tests can measure the shared rendering code. iOS appearance
/// and interaction are verified separately.
/// A stroke indicates a press while the accent and its label keep their contrast.
///
/// Colours are injected (the app passes `Color.palette.accent/onAccent`, the share extension
/// `AccentRole`), so this file needs neither UIKit nor the asset catalog.
///
/// States, all with the same size (`PrimaryButtonGeometryTests`):
/// - enabled, or busy (`ButtonWork` `.working`/`.done`, disabled but still the accent): `fill`
///   with `onFill` for the label, icon (foreground) and spinner (tint);
/// - disabled and idle: the system's tertiary fill with secondary text, like a disabled system
///   button;
/// - pressed: the same surface and ink with an outline.
public struct PrimaryButtonStyle: ButtonStyle {
  public let fill: Color
  public let onFill: Color

  public init(fill: Color, onFill: Color) {
    self.fill = fill
    self.onFill = onFill
  }

  public func makeBody(configuration: Configuration) -> some View {
    PrimaryButtonFace(isPressed: configuration.isPressed, fill: fill, onFill: onFill) {
      configuration.label
    }
  }
}

/// How a primary button looks for its enabled and work states.
enum PrimaryButtonLook: Equatable {
  /// `fill` with `onFill`: enabled, or busy (a running or finished action keeps its colours).
  case accent
  /// Disabled and idle: the system's disabled look.
  case unavailable

  init(isEnabled: Bool, work: ButtonWork) {
    self = isEnabled || work != .idle ? .accent : .unavailable
  }
}

/// Sizes that never depend on the state (only on the control size and the text).
enum PrimaryButtonMetrics {
  static let horizontalPadding = ControlSpacing.extraLarge
  static let verticalPadding = ControlSpacing.large
  /// 50 pt for `.large` and `.extraLarge` (the system's large button), else 44 pt: never below the
  /// 44 pt tap target, even for `.small` and `.mini`. Taller text grows the button past it.
  static func minHeight(_ controlSize: ControlSize) -> CGFloat {
    switch controlSize {
    case .large, .extraLarge: 50
    default: ControlSpacing.minimumTarget
    }
  }
}

/// The style's drawing, apart from `ButtonStyle` so tests can render the pressed state.
struct PrimaryButtonFace<Content: View>: View {
  let isPressed: Bool
  let fill: Color
  let onFill: Color
  let content: Content
  @Environment(\.isEnabled) private var isEnabled
  @Environment(\.buttonWork) private var work
  @Environment(\.controlSize) private var controlSize

  init(isPressed: Bool, fill: Color, onFill: Color, @ViewBuilder content: () -> Content) {
    self.isPressed = isPressed
    self.fill = fill
    self.onFill = onFill
    self.content = content()
  }

  var body: some View {
    let minHeight = PrimaryButtonMetrics.minHeight(controlSize)
    // A capsule on one line; taller (wrapped text) it keeps the capsule's end radius.
    let shape = RoundedRectangle(cornerRadius: minHeight / 2, style: .continuous)
    let accent = PrimaryButtonLook(isEnabled: isEnabled, work: work) == .accent
    content
      .font(.headline)
      .multilineTextAlignment(.center)
      .foregroundStyle(accent ? AnyShapeStyle(onFill) : AnyShapeStyle(.secondary))
      .tint(accent ? onFill : nil)
      .padding(.horizontal, PrimaryButtonMetrics.horizontalPadding)
      .padding(.vertical, PrimaryButtonMetrics.verticalPadding)
      .frame(minWidth: ControlSpacing.minimumTarget, minHeight: minHeight)
      // The whole button keeps the height its label needs, never squeezed back to `minHeight` by
      // a stack that offers less (see `SecondaryButtonStyle`).
      .fixedSize(horizontal: false, vertical: true)
      .background(accent ? AnyShapeStyle(fill) : AnyShapeStyle(.fill.tertiary), in: shape)
      .overlay {
        if isPressed {
          shape.strokeBorder(accent ? AnyShapeStyle(onFill) : AnyShapeStyle(.secondary), lineWidth: 2)
            .allowsHitTesting(false)
        }
      }
      .contentShape(shape)
  }
}
