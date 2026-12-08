import NettKit
import SwiftUI

extension View {
  /// VoiceOver reads the amounts inside `text` in words, as `MoneyText` does for a lone amount
  /// ("Add Rs 850.00 spend" → "Add 850 rupees spend"; `MoneyFormatter.speakingAmounts`).
  func speakingAmounts(of text: String) -> some View {
    accessibilityLabel(MoneyFormatter.speakingAmounts(in: text))
  }
}
