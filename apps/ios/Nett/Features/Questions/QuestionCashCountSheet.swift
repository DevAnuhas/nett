import NettKit
import SwiftUI

/// A cash-count question's answer: the counted amount on the keypad, then one button that says what
/// it records ("Record Rs 4,500.00 counted").
struct QuestionCashCountSheet: View {
  let step: QuestionFlow.Step
  let onCount: (Money) -> Void

  @Environment(\.dismiss) private var dismiss
  @State private var input: AmountInput

  init(step: QuestionFlow.Step, onCount: @escaping (Money) -> Void) {
    self.step = step
    self.onCount = onCount
    _input = State(initialValue: AmountInput(currency: QuestionChoices.countCurrency(step.question)))
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Text(step.question.prompt).font(.headline)
          if let detail = step.question.detail {
            Text(detail).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          }
          AmountKeypad(input: $input, title: "Counted")
          Button {
            onCount(input.money)
          } label: {
            Text(input.isEmpty ? "Type what you counted" : QuestionText.recordCount(input.money))
              .frame(maxWidth: .infinity, minHeight: 32)
          }
          .buttonStyle(.borderedProminent)
          .disabled(input.isEmpty)
        }
        .padding()
      }
      .background(Color.palette.page)
      .navigationTitle(step.option.label)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
    .presentationDetents([.large])
  }
}
