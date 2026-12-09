import NettKit
import SwiftUI

extension EnvironmentValues {
  @Entry var recurringCharges: RecurringChargesModel? = nil
}

struct RecurringQuestionsSection: View {
  let model: RecurringChargesModel
  let today: LocalDate
  @Environment(UndoCenter.self) private var notices

  var body: some View {
    Section("Possible recurring charges") {
      ForEach(model.suggestions) { suggestion in
        VStack(alignment: .leading, spacing: 8) {
          RecurringChargeHeading(charge: suggestion)
          LabeledContent("Statement dates") {
            Text(suggestion.evidence.map { DayText.shortDate($0.date, today: today) }.joined(separator: " · "))
              .multilineTextAlignment(.trailing)
          }
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)

          decisionButton(systemImage: "checkmark", charge: suggestion, decision: .confirmed)
          decisionButton(systemImage: "xmark", charge: suggestion, decision: .dismissed)
        }
      }
    }
  }

  /// The app's secondary button, as every other secondary; the confirm carries the accent. The
  /// server keeps a decision for good (it has no way to take one back yet), so there is no Undo.
  private func decisionButton(
    systemImage: String, charge: RecurringCharge, decision: RecurringDecisionInput.Decision
  ) -> some View {
    let pending = model.pendingDecision(for: charge.seriesId)
    return Button {
      Task {
        if let message = await model.decide(charge, as: decision) { notices.notify(message) }
      }
    } label: {
      WorkingLabel(RecurringChargesModel.label(decision), systemImage: systemImage)
        .frame(maxWidth: .infinity)
    }
    .buttonStyle(.nettSecondary)
    .tint(decision == .confirmed ? Color.palette.accent : Color.palette.textPrimary)
    .buttonWork(.working(when: pending == decision))
    .disabled(pending != nil)
  }
}

struct ConfirmedRecurringSection: View {
  let model: RecurringChargesModel
  let today: LocalDate

  var body: some View {
    Section("Recurring charges") {
      ForEach(model.confirmed) { charge in
        VStack(alignment: .leading, spacing: 4) {
          RecurringChargeHeading(charge: charge)
          Text(expectedDate(charge))
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
    }
  }

  private func expectedDate(_ charge: RecurringCharge) -> String {
    if let date = charge.nextExpected, LocalDate(date) != nil {
      "Expected around \(DayText.shortDate(date, today: today))"
    } else {
      "Waiting for the next charge"
    }
  }
}

private struct RecurringChargeHeading: View {
  let charge: RecurringCharge

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(charge.merchant).font(.headline)
      // The amount stays whole; the cadence goes under it when the line can't hold both.
      Group {
        if RecurringCadence.known.contains(charge.cadence) {
          AmountPhrase(charge.cadence.rawValue.capitalized) { MoneyText(money: charge.amount) }
        } else {
          MoneyText(money: charge.amount)
        }
      }
      .font(.subheadline)
    }
    .accessibilityElement(children: .combine)
  }
}
