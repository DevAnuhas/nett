import SwiftUI
import UIKit

/// A machine string, such as a URL, a token or a command, shown so that it reads exactly as it is.
///
/// - **Wrapping:** it wraps at any character and never gains a hyphen. SwiftUI's `Text` hyphenates a
///   word wider than its line, and SwiftUI has no setting to stop it. In a URL or a token an inserted
///   hyphen reads as part of the value (10 Dec 2026: the MCP server URL read "su-pabase.co" on a
///   small phone at the default size, and "qvyi-wmqswyert-" at the largest).
/// - **Text:** UIKit's text view is told never to hyphenate. The text is monospaced, selectable
///   (a selection copies exactly the value), and grows with the reader's text size.
struct MachineText: UIViewRepresentable {
  let value: String
  /// The text style its size follows (`.callout` for a URL or a command, `.body` for a secret).
  let textStyle: UIFont.TextStyle

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.isEditable = false
    view.isSelectable = true
    view.isScrollEnabled = false
    view.backgroundColor = .clear
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    view.textContainer.lineBreakMode = .byCharWrapping
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    view.attributedText = Self.attributed(value, textStyle: textStyle, size: context.environment.dynamicTypeSize)
  }

  /// As tall as its wrapped lines at the offered width.
  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite else { return nil }
    let fitted = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    return CGSize(width: width, height: ceil(fitted.height))
  }

  /// The value in the monospaced system font at the reader's text size, wrapping at any character,
  /// never hyphenated.
  static func attributed(_ value: String, textStyle: UIFont.TextStyle, size: DynamicTypeSize) -> NSAttributedString {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    let pointSize = UIFont.preferredFont(forTextStyle: textStyle, compatibleWith: traits).pointSize
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byCharWrapping
    paragraph.hyphenationFactor = 0
    return NSAttributedString(
      string: value,
      attributes: [
        .font: UIFont.monospacedSystemFont(ofSize: pointSize, weight: .regular),
        // The palette's text colour, as the tab bar's titles take it (dark: the owner's colour set).
        .foregroundColor: UIColor(Color.palette.textPrimary),
        .paragraphStyle: paragraph,
      ])
  }
}
