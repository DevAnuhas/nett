import NettKit
import SwiftUI

/// "Something else" in the person's own words (docs/ai.md §5, D-117), at the top of the sheet for a
/// question about one payment: write what happened, "Working it out…" with Cancel, the exact
/// preview with Confirm (or a follow-up to answer first), then "Remember this for next time?". The
/// sheet's lists stay below it: when the AI can't help, the words stay and the person files it
/// there. Words and layout are proposed for the owner (DECISIONS-FOR-OWNER, "Proposed in the build").
struct ExplainSection: View {
  @Bindable var model: ExplainModel
  /// Confirm wrote it, and the remember offer (if any) is answered: the sheet closes.
  let done: (ConfirmResult) -> Void

  var body: some View {
    Section {
      switch model.phase {
      case .writing:
        writing
      case .working:
        working
      case .proposal(let result), .confirming(let result):
        proposal(result)
      case .confirmed(let confirmed, let offer):
        if let offer {
          rememberOffer(offer)
        } else {
          Text(ExplainModel.filedMessage).foregroundStyle(Color.palette.textPrimary)
            .onAppear { done(confirmed) }
        }
      case .remembering(_, let offer):
        rememberOffer(offer)
      }
      if let notice = model.notice {
        Label(notice, systemImage: "info.circle").font(.callout).foregroundStyle(Color.palette.textMuted)
      }
    } header: {
      Text(ExplainModel.prompt).textCase(nil)
    }
  }

  // MARK: Steps

  private var writing: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField(ExplainModel.placeholder, text: $model.text, axis: .vertical)
        .lineLimit(3...6)
        .foregroundStyle(Color.palette.textPrimary)
        .accessibilityLabel(ExplainModel.prompt)
      PrimaryButton(ExplainModel.explainLabel, systemImage: "text.bubble") { model.explain() }
        .disabled(!model.canExplain)
    }
  }

  private var working: some View {
    HStack(spacing: 12) {
      ProgressView()
      Text(ExplainModel.workingLabel).foregroundStyle(Color.palette.textPrimary)
      Spacer()
      Button(ExplainModel.cancelLabel) { model.cancel() }
        .buttonStyle(.bordered)
    }
    .accessibilityElement(children: .combine)
  }

  private func proposal(_ result: ExplainResult) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(ExplainModel.previewTitle).font(.headline).foregroundStyle(Color.palette.textPrimary)
      ForEach(ProposalLines.lines(result.preview)) { line in
        HStack(alignment: .firstTextBaseline) {
          VStack(alignment: .leading, spacing: 2) {
            Text(line.title).foregroundStyle(Color.palette.textPrimary)
            if let detail = line.detail {
              Text(detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
            }
          }
          Spacer()
          if let amount = line.amount {
            Text(amount).monospacedDigit().foregroundStyle(Color.palette.textPrimary)
          }
        }
        .accessibilityElement(children: .combine)
      }
      if let followUp = result.followUp {
        Text(followUp.question).foregroundStyle(Color.palette.textPrimary)
        TextField(ExplainModel.answerLabel, text: $model.answerText, axis: .vertical)
          .lineLimit(1...4)
        Button {
          model.answer()
        } label: {
          WorkingLabel(ExplainModel.answerLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .disabled(!model.canAnswer)
      } else {
        PrimaryButton(ExplainModel.confirmLabel, systemImage: "checkmark", work: .working(when: model.isConfirming)) {
          Task { _ = await model.confirm() }
        }
        .disabled(!model.canConfirm)
      }
      Button(ExplainModel.rewriteLabel) { model.rewrite() }
        .buttonStyle(.borderless)
    }
  }

  private func rememberOffer(_ offer: RememberOffer) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(ExplainModel.filedMessage).font(.headline).foregroundStyle(Color.palette.textPrimary)
      Text(ExplainModel.rememberQuestion).foregroundStyle(Color.palette.textPrimary)
      Text(offer.fact).font(.callout).foregroundStyle(Color.palette.textMuted)
      HStack(spacing: 12) {
        Button {
          Task { await model.remember() }
        } label: {
          WorkingLabel(ExplainModel.rememberLabel, systemImage: "brain").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .buttonWork(.working(when: model.isRemembering))
        Button {
          model.declineRemember()
        } label: {
          Text(ExplainModel.notNowLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
      }
    }
  }
}
