import NettKit
import SwiftUI

/// "Something else" in the person's own words (docs/ai.md §5, D-117), at the top of the sheet for a
/// question about one payment: write what happened, "Working it out…" with Cancel, the exact
/// preview with Confirm (or a follow-up to answer first), then "Remember this for next time?". The
/// sheet's lists stay below it: when the AI can't help, the words stay and the person files it
/// there. Words and layout are proposed for the owner (DECISIONS-FOR-OWNER, "Proposed in the build").
struct ExplainSection: View {
  @Bindable var model: ExplainModel
  @Environment(ShellContext.self) private var shell
  /// "Read and agree": the notice's disclosure, over this sheet ("Not now" is remembered as the
  /// notice's, so it isn't shown again right after).
  @State private var agreement: AINoticeModel?

  /// Whether the words box is offered (the person's AI state; the server decides the rest).
  private var availability: ExplainAvailability { ExplainAvailability.of(shell.gate.profile) }

  private var today: LocalDate { LocalDate(containing: .now, in: .current) }

  private var heading: String {
    if model.phase == .writing, availability.message != nil { return ExplainAvailability.unavailableHeading }
    return model.heading
  }

  var body: some View {
    Section {
      switch model.phase {
      case .writing:
        if let message = availability.message {
          unavailable(message)
        } else {
          writing
        }
      case .working:
        working
      case .proposal(let result), .confirming(let result), .unconfirmed(let result):
        proposal(result)
      case .confirmed(_, let offer?), .remembering(_, let offer):
        rememberOffer(offer)
      case .confirmed(_, nil):
        Text(model.source.filedMessage).foregroundStyle(Color.palette.textPrimary)
      }
      if let notice = availability.shownNotice(model.notice) {
        Label(notice, systemImage: "info.circle").font(.callout).foregroundStyle(Color.palette.textMuted)
      }
    } header: {
      // "From what Nett remembers" over a remembered split's preview, the prompt to write, or, with
      // no box to write in, what the section is about.
      Text(heading).textCase(nil)
    }
    // The profile may be days old: read it again (the gate drops a read a save overtook).
    .task { await shell.gate.reloadProfile() }
    // On the Section, not the reason's row: a successful Agree removes that row.
    .nettSheet(
      isPresented: Binding(
        get: { agreement?.isPresented == true },
        set: { shown in if !shown { agreement?.sheet?.closeDisclosure() } }),
      onDismiss: {
        if let shown = agreement { Task { await shell.gate.closeNotice(shown) } }
        agreement = nil
      }
    ) {
      if let agreement, let sheet = agreement.sheet {
        AIDisclosureSheet(model: sheet) { saved in
          Task { await shell.gate.updateAIProfile(saved, session: agreement.session) }
        }
          .privacyCover(shell.lock)
      }
    }
  }

  // MARK: Steps

  /// AI won't run for this person: why, and "Read and agree" when the reason is consent. The
  /// question's own answers below still work.
  private func unavailable(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(message).foregroundStyle(Color.palette.textPrimary)
      if availability.offersAgreement {
        Button(AISettingsModel.readAndAgreeLabel) { Task { await startAgreement() } }
          .buttonStyle(.nettSecondary)
      }
    }
  }

  private func startAgreement() async {
    guard let session = await shell.gate.activeSession(), let profile = shell.gate.profile,
      session.userId == profile.userId, agreement == nil
    else { return }
    let notice = AINoticeModel(api: shell.services.api, preferences: shell.preferences, session: session)
    notice.open(profile)
    if notice.isPresented { agreement = notice }
  }

  private var writing: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField(ExplainModel.placeholder, text: $model.text, axis: .vertical)
        .lineLimit(3...6)
        .foregroundStyle(Color.palette.textPrimary)
        .accessibilityLabel(ExplainModel.prompt)
      if model.isTooLong {
        Text(ExplainModel.tooLong).font(.footnote).foregroundStyle(Color.palette.danger)
      }
      PrimaryButton(ExplainModel.explainLabel, systemImage: "text.bubble") { model.explain() }
        .disabled(!model.canExplain)
    }
  }

  /// The words stay in view while Nett works them out. "Working it out…" and Cancel share a line
  /// while both fit, else Cancel goes under it; Cancel stays its own VoiceOver element (it was
  /// merged into the status, so it couldn't be found or activated on its own).
  private var working: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(model.text).font(.callout).foregroundStyle(Color.palette.textMuted).lineLimit(4)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) {
          workingStatus
          Spacer(minLength: 0)
          cancelWorking
        }
        VStack(alignment: .leading, spacing: 8) {
          workingStatus
          cancelWorking
        }
      }
    }
  }

  private var workingStatus: some View {
    HStack(spacing: 12) {
      ProgressView()
      Text(ExplainModel.workingLabel).foregroundStyle(Color.palette.textPrimary)
    }
    .accessibilityElement(children: .combine)
  }

  private var cancelWorking: some View {
    Button(ExplainModel.cancelLabel) { model.cancel() }
      .buttonStyle(.nettSecondary)
  }

  private func proposal(_ result: ExplainResult) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      if let fact = model.rememberedFact {
        // Only over the remembered split's own preview (the heading says where it came from).
        Text(fact).font(.callout).foregroundStyle(Color.palette.textPrimary)
      }
      Text(ExplainModel.previewTitle).font(.headline).foregroundStyle(Color.palette.textPrimary)
      ForEach(ProposalLines.lines(result.preview, today: today)) { line in
        // The line's words get the row's width; its amount stays whole (`NameAmountRow`).
        NameAmountRow {
          Text(line.title).foregroundStyle(Color.palette.textPrimary)
          if let detail = line.detail {
            Text(detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
          }
        } amount: {
          if let amount = line.amount {
            MoneyText(money: amount, sign: .never)
          }
        }
        .accessibilityElement(children: .combine)
      }
      if let followUp = result.followUp, case .proposal = model.phase {
        Text(followUp.question).foregroundStyle(Color.palette.textPrimary)
        TextField(ExplainModel.answerLabel, text: $model.answerText, axis: .vertical)
          .lineLimit(1...4)
        Button {
          model.answer()
        } label: {
          WorkingLabel(ExplainModel.answerLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettSecondary)
        .disabled(!model.canAnswer)
      } else {
        if result.followUp == nil, !result.isConfirmable {
          // A line, or a value in one, this version can't show: no Confirm, and this says why.
          Text(ProposalLines.unknownLine).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
        PrimaryButton(ExplainModel.confirmLabel, systemImage: "checkmark", work: .working(when: model.isConfirming)) {
          Task { _ = await model.confirm() }
        }
        .disabled(!model.canConfirm)
      }
      if case .proposal = model.phase {
        Button(ExplainModel.rewriteLabel) { model.rewrite() }
          .buttonStyle(.borderless)
          .frame(minHeight: 44)
          .contentShape(.rect)
      }
    }
  }

  private func rememberOffer(_ offer: RememberOffer) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(model.source.filedMessage).font(.headline).foregroundStyle(Color.palette.textPrimary)
      Text(ExplainModel.rememberQuestion).foregroundStyle(Color.palette.textPrimary)
      Text(offer.fact).font(.callout).foregroundStyle(Color.palette.textMuted)
      // Side by side while both fit whole; one under the other at large text (no word broken).
      RowActions {
        Button {
          Task { await model.remember() }
        } label: {
          WorkingLabel(ExplainModel.rememberLabel, systemImage: "brain").frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettSecondary)
        .buttonWork(.working(when: model.isRemembering))
        Button {
          model.declineRemember()
        } label: {
          Text(ExplainModel.notNowLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettSecondary)
        .disabled(model.isRemembering)
      }
    }
  }
}
