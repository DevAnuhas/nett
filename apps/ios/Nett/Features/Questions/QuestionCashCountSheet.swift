import NettKit
import SwiftUI

/// A cash-count question's answer, laid out as the cash count sheet is: what Nett expects, the
/// counted amount on the keypad with the gap explained live, then one button that says what it
/// records ("Record Rs 4,500.00 counted"), kept above the keypad at every text size. The sheet
/// closes on that tap and the answer is written as every other answer is (the card goes at once;
/// the snackbar offers Undo, or the alert says why it failed), so nothing runs while it is open.
struct QuestionCashCountSheet: View {
  let step: QuestionFlow.Step
  let onCount: (Money) -> Void

  @Environment(\.dismiss) private var dismiss
  @Environment(AppServices.self) private var services
  @State private var input: AmountInput
  /// What nett expects in the wallet; nil until read (or when it could not be).
  @State private var expected: Money?

  init(step: QuestionFlow.Step, onCount: @escaping (Money) -> Void) {
    self.step = step
    self.onCount = onCount
    _input = State(initialValue: AmountInput(currency: QuestionChoices.countCurrency(step.question)))
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          AmountSentence(step.question.prompt).font(.headline)
          if let detail = step.question.detail {
            AmountSentence(detail).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          }
          if let expected {
            // Before anything is typed, as the cash count sheet says it.
            NameAmountRow {
              Text("Nett expects")
            } amount: {
              MoneyText(money: expected).font(.headline)
            }
            .foregroundStyle(Color.palette.textPrimary)
            .accessibilityElement(children: .combine)
          }
          AmountKeypad(input: $input, title: "Counted")
          if let expected, !input.isEmpty {
            AmountSentence(CashCountWording.preview(expected: expected, counted: input.money))
              .font(.subheadline)
              .foregroundStyle(Color.palette.textMuted)
              .frame(maxWidth: .infinity, alignment: .leading)
              .accessibilityAddTraits(.updatesFrequently)
          }
        }
        .padding()
      }
      .background(Color.palette.page)
      .safeAreaInset(edge: .bottom) {
        PrimaryButton(input.isEmpty ? "Type what you counted" : QuestionText.recordCount(input.money)) {
          onCount(input.money)
        }
        .controlSize(.large)
        .disabled(input.isEmpty)
        .padding(16)
        .background(.bar)
      }
      .navigationTitle(step.option.label)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
    .task {
      guard expected == nil, let accounts = try? await services.api.accounts() else { return }
      expected = CashCountWording.expectedCash(in: accounts.accounts, currency: input.currency)
    }
  }
}
