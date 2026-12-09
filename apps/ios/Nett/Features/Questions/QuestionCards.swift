import NettKit
import SwiftUI

/// One answer as a full-width button that says its outcome. The best guess carries the accent;
/// the others the text colour. Not `.borderedProminent`: a list of questions would otherwise show
/// many primary buttons at once (trust rule 4).
struct OptionButton: View {
  let title: String
  var hint: String? = nil
  var isBestGuess = false
  /// Where the pre-selected option came from, in words ("Suggested", "Your rule"); never a percentage.
  var provenance: String? = nil
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      VStack(alignment: .leading, spacing: 2) {
        if let provenance {
          // Primary text, not the accent: the accent on its own tinted fill is about 4:1 in light
          // mode, under AA for 12 pt text.
          Text(provenance).font(.caption.weight(.semibold)).foregroundStyle(Color.palette.textPrimary)
        }
        Text(title).fontWeight(isBestGuess ? .semibold : .regular).speakingAmounts(of: title)
        if let hint {
          Text(hint).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
    }
    .buttonStyle(.nettSecondary)
    .tint(isBestGuess ? Color.palette.accent : Color.palette.textPrimary)
    .accessibilityHint(QuestionChoices.optionHint(isBestGuess: isBestGuess, provenance: provenance))
  }
}

/// A remembered split on a card (docs/ai.md §7): the fact in plain words and "Use this", which opens
/// Something else on its preview to confirm. It never files by itself.
struct RememberedSplitPanel: View {
  let fact: String
  let action: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(ExplainModel.rememberedTitle).font(.caption.weight(.semibold)).foregroundStyle(Color.palette.accent)
      Text(fact).font(.subheadline).foregroundStyle(Color.palette.textPrimary)
      Button(action: action) {
        // Primary text on the accent's tinted fill (the accent itself is under 4.5:1 there in light
        // mode).
        Text(ExplainModel.useRememberedLabel)
          .foregroundStyle(Color.palette.textPrimary)
          .frame(maxWidth: .infinity, minHeight: 32)
      }
      .buttonStyle(.nettSecondary)
      .tint(Color.palette.accent)
    }
    .padding(12)
    .background(Color.palette.raised, in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .contain)
  }
}

/// "Something else": opens the sheet, so it looks like a link to more (trust rule 7).
struct SomethingElseButton: View {
  let title: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack {
        Text(title)
        Spacer()
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).accessibilityHidden(true)
      }
      .frame(maxWidth: .infinity, minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.borderless)
    .tint(Color.palette.accent)
  }
}

/// One merchant nett has not learned (D-053): the label, "<n> times · Rs <whole> · <months>", and
/// one-tap answers naming the outcome ("File 12 as Groceries"), best guess first.
struct GroupCardView: View {
  let group: QuestionGroup
  let today: LocalDate
  let isPending: Bool
  let actions: QuestionActions
  var merchantLogo: MerchantLogo? = nil

  var body: some View {
    let (choices, other) = QuestionChoices.groupChoices(group)
    VStack(alignment: .leading, spacing: 12) {
      MerchantLogoHeader(asset: merchantLogo) {
        VStack(alignment: .leading, spacing: 4) {
          Text(group.label)
            .font(.headline)
            .foregroundStyle(Color.palette.textPrimary)
          Text(QuestionText.groupFacts(group, today: today))
            .speakingAmounts(of: QuestionText.groupFacts(group, today: today))
            .font(.subheadline)
            .monospacedDigit()
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      VStack(spacing: 8) {
        ForEach(choices) { option in
          OptionButton(
            title: QuestionText.fileGroup(group.count, as: option.label), hint: option.hint,
            isBestGuess: option.id == group.bestOptionId,
            provenance: QuestionChoices.groupProvenanceLabel(group, optionId: option.id)
          ) {
            actions.choose(group, option)
          }
        }
        if let other {
          SomethingElseButton(title: other.label) { actions.somethingElse(group) }
        }
        if let review = QuestionChoices.groupReviewTitle(group, disclosureApproved: AIDisclosure.current.approved) {
          SomethingElseButton(title: review) { actions.reviewOnePayment(group) }
        }
      }
      .disabled(isPending)
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .contain)
  }
}

/// A short attention flag: "Does not add up", "Unknown account", "Large amount".
struct QuestionFlagLabel: View {
  let text: String

  var body: some View {
    Label(text, systemImage: "exclamationmark.circle")
      .labelStyle(.inlineIcon)
      .font(.caption.weight(.semibold))
      .foregroundStyle(Color.palette.warning)
  }
}

/// One question in plain words with its one-tap answers, best guess first; a cash count offers
/// its count, "Something else" its sheet.
struct SingleQuestionView: View {
  let question: QuestionCard
  let isPending: Bool
  let actions: QuestionActions

  var body: some View {
    let (choices, other) = QuestionChoices.singleChoices(question)
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 6) {
        if let flag = QuestionText.flag(question) {
          QuestionFlagLabel(text: flag)
        }
        Text(question.prompt)
          .speakingAmounts(of: question.prompt)
          .font(.headline)
          .foregroundStyle(Color.palette.textPrimary)
          .accessibilityAddTraits(.isHeader)
        if let detail = question.detail {
          Text(detail).font(.subheadline).foregroundStyle(Color.palette.textMuted).speakingAmounts(of: detail)
        }
      }
      if let remembered = QuestionChoices.usableRemembered(question) {
        RememberedSplitPanel(fact: remembered.fact) { actions.useRemembered(question) }
          .disabled(isPending)
      }
      VStack(spacing: 8) {
        let first = QuestionChoices.firstOptionId(question)
        ForEach(choices) { option in
          OptionButton(
            title: option.label, hint: option.hint, isBestGuess: option.id == first,
            provenance: option.id == first ? QuestionChoices.provenanceLabel(question) : nil
          ) {
            actions.choose(question, option)
          }
        }
        if let other {
          SomethingElseButton(title: other.label) { actions.somethingElse(question) }
        }
      }
      .disabled(isPending)
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .contain)
  }
}

/// Every answer of a question as menu items: the context menu and the VoiceOver actions say the
/// same as the swipe actions and buttons.
struct QuestionMenuItems: View {
  let question: QuestionCard
  let actions: QuestionActions

  var body: some View {
    let (choices, other) = QuestionChoices.singleChoices(question)
    ForEach(choices) { option in
      Button(option.label, role: QuestionChoices.isDestructive(option.action) ? .destructive : nil) {
        actions.choose(question, option)
      }
    }
    if let other {
      Button(other.label, systemImage: "ellipsis.circle") { actions.somethingElse(question) }
    }
    if QuestionChoices.usableRemembered(question) != nil {
      Button(ExplainModel.useRememberedAction, systemImage: "brain") { actions.useRemembered(question) }
    }
    if question.transaction != nil {
      Button("View transaction", systemImage: "doc.text.magnifyingglass") { actions.viewTransaction(question) }
    }
  }
}
