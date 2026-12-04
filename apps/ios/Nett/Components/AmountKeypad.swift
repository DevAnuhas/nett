import NettKit
import SwiftUI

/// A numeric keypad over `AmountInput` (integer maths only): the amount as typed, large, with
/// monospaced digits; keys 1–9, ".", 0 and delete; a refused key gives an error haptic. Used by
/// every amount entry (cash count, spend, settle, plan values).
struct AmountKeypad: View {
  @Binding var input: AmountInput
  /// Spoken and shown above the amount, e.g. "Counted".
  let title: String
  @State private var refused = 0
  @State private var pressed = 0

  private let rows: [[AmountInput.Key]] = [
    [.digit(1), .digit(2), .digit(3)],
    [.digit(4), .digit(5), .digit(6)],
    [.digit(7), .digit(8), .digit(9)],
    [.decimalPoint, .digit(0), .backspace],
  ]

  var body: some View {
    VStack(spacing: 16) {
      VStack(spacing: 4) {
        Text(title).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        Text(input.isEmpty ? MoneyFormatter.format(Money(minor: 0, currency: input.currency)) : displayed)
          .font(.system(.largeTitle, design: .rounded, weight: .semibold))
          .monospacedDigit()
          .minimumScaleFactor(0.5)
          .lineLimit(1)
          .foregroundStyle(input.isEmpty ? Color.palette.textMuted : Color.palette.textPrimary)
          .contentTransition(.numericText())
          .accessibilityLabel(title)
          .accessibilityValue(input.money.spokenDescription)
      }
      .contextMenu {
        Button("Paste", systemImage: "doc.on.clipboard") {
          if let text = UIPasteboard.general.string, !input.paste(text) { refused += 1 }
        }
      }
      Grid(horizontalSpacing: 12, verticalSpacing: 12) {
        ForEach(rows.indices, id: \.self) { row in
          GridRow {
            ForEach(rows[row], id: \.self) { key in
              Button {
                if input.press(key) { pressed += 1 } else { refused += 1 }
              } label: {
                label(for: key)
                  .font(.title2)
                  .frame(maxWidth: .infinity, minHeight: 52)
              }
              .buttonStyle(.bordered)
              .tint(Color.palette.textPrimary)
              .accessibilityLabel(accessibilityName(for: key))
              .disabled(key == .decimalPoint && input.exponent == 0)
            }
          }
        }
      }
    }
    .sensoryFeedback(.selection, trigger: pressed)
    .sensoryFeedback(.error, trigger: refused)
  }

  /// The typed amount with the currency prefix, e.g. "Rs 4,500.5" while typing.
  private var displayed: String { MoneyFormatter.prefix(input.currency) + input.display }

  @ViewBuilder private func label(for key: AmountInput.Key) -> some View {
    switch key {
    case .digit(let d): Text("\(d)")
    case .decimalPoint: Text(".")
    case .backspace: Image(systemName: "delete.left")
    case .clear: Text("C")
    }
  }

  private func accessibilityName(for key: AmountInput.Key) -> String {
    switch key {
    case .digit(let d): "\(d)"
    case .decimalPoint: "Decimal point"
    case .backspace: "Delete"
    case .clear: "Clear"
    }
  }
}

#Preview {
  @Previewable @State var input = AmountInput(currency: "LKR")
  AmountKeypad(input: $input, title: "Counted").padding()
}
