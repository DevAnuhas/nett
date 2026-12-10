import SwiftUI

/// A button's label that shows `ButtonWork` without changing the button's size.
///
/// The idle label is always laid out, so every state has the same frame:
/// - with an icon, the icon is hidden in place and the spinner or checkmark is drawn over it, so the
///   mark takes the icon's slot and the title stays;
/// - without one, the title is hidden in place and the mark is drawn over its centre.
///
/// The spinner is `.small` whatever the button's control size: a `.large` one is 37 pt, taller than
/// the text, which is what made buttons grow while loading. Colours come from the button style
/// (`PrimaryButtonStyle` sets foreground and tint to the on-accent colour). Digits are monospaced
/// (amounts in labels don't jitter), an amount in the title is kept whole (an `AmountSentence`: "Move Rs 50,000.00
/// to savings" wraps between words, never between "Rs" and its digits, and an amount wider than the
/// line takes a line of its own: owner, 9 Dec 2026, "amounts must never wrap"), and VoiceOver reads the title's own words with amounts in words, then the state.
///
/// At accessibility text sizes the icon is left out (`icon(_:at:)`), so every word of the title has
/// the button's full width; the label then works as one without an icon.
public struct WorkingLabel: View {
  let title: String
  let systemImage: String?
  let sizingTitle: String?
  @ScaledMetric(relativeTo: .headline) private var iconWidth = ControlSpacing.extraLarge
  @Environment(\.buttonWork) private var work
  @Environment(\.dynamicTypeSize) private var typeSize

  /// `title` names the outcome ("Record Rs 4,500.00 counted"); `systemImage` is an SF Symbol.
  public init(_ title: String, systemImage: String? = nil, sizingTitle: String? = nil) {
    self.title = title
    self.systemImage = systemImage
    self.sizingTitle = sizingTitle
  }

  public var body: some View {
    Group {
      if let systemImage = Self.icon(systemImage, at: typeSize) {
        HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.medium) {
          slot(Image(systemName: systemImage).frame(minWidth: iconWidth))
          text
        }
      } else {
        slot(text)
      }
    }
    .monospacedDigit()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(MoneyFormatter.speakingAmounts(in: title))
    .accessibilityValue(work.spokenValue)
  }

  /// The title is an `AmountSentence`: an amount wider than the line goes on a line of its own,
  /// whole, instead of breaking after "Rs" ("Move Rs 50,000.00 to Sampath savings" at the largest
  /// text: review of #117, 10 Dec 2026).
  @ViewBuilder private var text: some View {
    if let sizingTitle {
      // A small set of actions use different words while working or retrying.
      ZStack(alignment: Alignment(horizontal: .leading, vertical: .firstTextBaseline)) {
        AmountSentence(sizingTitle).hidden()
        AmountSentence(title)
      }
    } else {
      AmountSentence(title)
    }
  }

  /// The icon drawn beside the title: none at accessibility sizes. There the icon's column, scaled
  /// with the text, left the title so little width that a word broke inside itself ("Add a pass-key"
  /// on a 375 pt phone at the largest size; review of #117, 10 Dec 2026). Without it the title takes
  /// the full width and the spinner is drawn over the hidden title. VoiceOver never read the icon,
  /// so it hears the same.
  static func icon(_ systemImage: String?, at typeSize: DynamicTypeSize) -> String? {
    typeSize.isAccessibilitySize ? nil : systemImage
  }

  /// `content` keeps its place and size in every state; the state's mark is drawn over it.
  private func slot(_ content: some View) -> some View {
    content
      .opacity(work == .idle ? 1 : 0)
      .overlay { WorkMark(work: work) }
  }
}

/// The spinner or the checkmark drawn over a hidden icon or title.
struct WorkMark: View {
  let work: ButtonWork

  var body: some View {
    switch work {
    case .idle:
      EmptyView()
    case .working:
      ProgressView().controlSize(.small)
    case .done:
      Image(systemName: "checkmark")
    }
  }
}
