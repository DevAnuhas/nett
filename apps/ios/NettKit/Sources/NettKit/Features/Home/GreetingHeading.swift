import SwiftUI

/// Home's greeting as its heading (owner, UI4, 4 Dec 2026): never truncated. The navigation bar's
/// large title is one line and ends a long name with "…", so Home draws the greeting itself, in the
/// large title's style, as the first thing on the page.
///
/// One line when the whole greeting fits ("Good morning, Sam"). Otherwise the name moves to the next
/// line ("Good morning," / "Sampleperson Longname"), and either line wraps again if it is still too
/// long (a very long name, the largest text sizes): the heading grows taller, never shrinks or cuts.
/// VoiceOver reads it once, as one heading. Until Home has loaded (no greeting yet) it says
/// "Home", as the bar's title did.
public struct GreetingHeading: View {
  let greeting: GreetingText.Greeting

  public init(_ greeting: GreetingText.Greeting?) {
    self.greeting = greeting ?? GreetingText.Greeting(salutation: Self.untilLoaded, name: nil)
  }

  /// The heading before the greeting is known.
  public static let untilLoaded = "Home"

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      Text(greeting.text)
        .lineLimit(1)
      VStack(alignment: .leading, spacing: 0) {
        Text(greeting.lead)
        if let name = greeting.name {
          Text(name)
        }
      }
      .fixedSize(horizontal: false, vertical: true)
    }
    .font(GreetingHeading.font)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(greeting.text)
    .accessibilityAddTraits(.isHeader)
  }

  /// The navigation bar's large title style: Dynamic Type's large title, bold.
  public static let font = Font.largeTitle.bold()
}
