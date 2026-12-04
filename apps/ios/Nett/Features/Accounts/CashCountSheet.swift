import NettKit
import SwiftUI

/// Count cash (§5.4, web `components/cash/*`): what nett expects, the keypad "Counted", the gap
/// explained in words while typing (the preview, trust rule 2), "Record Rs 4,500.00 counted", then
/// what was posted. Closing offers Undo for 8 s when the count posted a transaction (proposed:
/// Undo voids it; the count stays in the history).
struct CashCountSheet: View {
  @Environment(AppServices.self) private var services
  private let accountId: String?
  private let onRecorded: ((CashCountResult) -> Void)?

  init(accountId: String? = nil, onRecorded: ((CashCountResult) -> Void)? = nil) {
    self.accountId = accountId
    self.onRecorded = onRecorded
  }

  var body: some View {
    CashCount(api: services.api, accountId: accountId, onRecorded: onRecorded)
  }
}

private struct CashCount: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(UndoCenter.self) private var undoCenter
  @State private var model: CashCountModel
  @State private var error: APIError?
  @State private var undoOffered = false
  let onRecorded: ((CashCountResult) -> Void)?

  init(api: any NettAPI, accountId: String?, onRecorded: ((CashCountResult) -> Void)?) {
    _model = State(initialValue: CashCountModel(api: api, accountId: accountId))
    self.onRecorded = onRecorded
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if let result = model.result {
            Outcome(result: result)
          } else if let place = model.place {
            LabeledContent {
              MoneyText(money: model.expected).font(.headline)
            } label: {
              Text(place.name == "Cash" ? "Nett expects" : "Nett expects in \(place.name)")
            }
            .foregroundStyle(Color.palette.textPrimary)
            AmountKeypad(input: $model.input, title: "Counted")
            Text(model.preview ?? "Count the notes and coins you have. Nett compares them with what it expects.")
              .font(.callout)
              .foregroundStyle(model.preview == nil ? Color.palette.textMuted : Color.palette.textPrimary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .accessibilityAddTraits(.updatesFrequently)
          } else if let error = model.loadError {
            PlacesLoadFailed(error: error) { await model.load() }
          } else {
            ProgressView("Loading cash").frame(maxWidth: .infinity)
          }
        }
        .padding(16)
      }
      .background(Color.palette.page)
      .safeAreaInset(edge: .bottom) {
        Group {
          if model.result != nil {
            PrimaryButton("Done") { close() }
          } else if model.place != nil {
            PrimaryButton(model.recordLabel, work: .working(when: model.isRecording)) {
              Task { await record() }
            }
            .disabled(!model.canRecord)
          }
        }
        .padding(16)
        .background(.bar)
      }
      .navigationTitle("Count cash")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if model.result == nil {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        }
      }
      .placesErrorAlert($error)
      .sensoryFeedback(.success, trigger: model.result)
      .task { await model.load() }
      .onDisappear { offerUndo() }
    }
    .interactiveDismissDisabled(model.isRecording)
  }

  private func record() async {
    do throws(APIError) {
      try await model.record()
      if let result = model.result {
        AccessibilityNotification.Announcement(CashCountWording.summary(result).title).post()
        onRecorded?(result)
      }
    } catch {
      self.error = placesShown(error)
    }
  }

  /// Undo is offered from `onDisappear`, once the sheet is gone, so it gets its full 8 s.
  private func close() {
    dismiss()
  }

  /// Once, when the sheet goes away after a count that posted something.
  private func offerUndo() {
    guard !undoOffered, let result = model.result, result.transactionId != nil else { return }
    undoOffered = true
    let model = self.model
    let onRecorded = self.onRecorded
    undoCenter.placesOffer(CashCountWording.undoMessage(result)) { () async throws(APIError) in
      try await model.undo()
      onRecorded?(result)
    }
  }
}

/// What the count posted, with expected, counted and the gap (web `CashCountOutcome`).
private struct Outcome: View {
  let result: CashCountResult

  var body: some View {
    let summary = CashCountWording.summary(result)
    VStack(alignment: .leading, spacing: 16) {
      Label {
        VStack(alignment: .leading, spacing: 4) {
          Text(summary.title).font(.title3.weight(.semibold))
          Text(summary.detail).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
      } icon: {
        Image(systemName: summary.tone == .match ? "checkmark.seal.fill" : "exclamationmark.circle")
          .foregroundStyle(summary.tone == .match ? Color.palette.moneyIn : Color.palette.warning)
          .font(.title2)
      }
      .accessibilityElement(children: .combine)
      VStack(spacing: 10) {
        LabeledContent("Nett expected") { MoneyText(money: result.expected) }
        LabeledContent("You counted") { MoneyText(money: result.counted) }
        Divider()
        LabeledContent("Gap") { MoneyText(money: summary.gap).fontWeight(.semibold) }
      }
      .padding(16)
      .background(Color.palette.card, in: .rect(cornerRadius: 12))
    }
  }
}

#Preview("Count cash") {
  CashCountSheet().placesPreview()
}

#Preview("Count cash, dark") {
  CashCountSheet().placesPreview().preferredColorScheme(.dark)
}

#Preview("Count cash, largest text") {
  CashCountSheet().placesPreview().dynamicTypeSize(.accessibility5)
}
