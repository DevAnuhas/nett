import NettKit
import SwiftUI

/// One answer as a full-width button that says its outcome. The best guess carries the accent;
/// the others the text colour. Not `.borderedProminent`: a list of questions would otherwise show
/// many primary buttons at once (trust rule 4).
struct OptionButton: View {
  let title: String
  var hint: String? = nil
  var isBestGuess = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).fontWeight(isBestGuess ? .semibold : .regular).speakingAmounts(of: title)
        if let hint {
          Text(hint).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
    }
    .buttonStyle(.bordered)
    .tint(isBestGuess ? Color.palette.accent : Color.palette.textPrimary)
    .accessibilityHint(isBestGuess ? "Best guess" : "")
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

  var body: some View {
    let (choices, other) = QuestionChoices.groupChoices(group)
    VStack(alignment: .leading, spacing: 12) {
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
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      VStack(spacing: 8) {
        ForEach(choices) { option in
          OptionButton(
            title: QuestionText.fileGroup(group.count, as: option.label), hint: option.hint,
            isBestGuess: option.id == group.bestOptionId
          ) {
            actions.choose(group, option)
          }
        }
        if let other {
          SomethingElseButton(title: other.label) { actions.somethingElse(group) }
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
      VStack(spacing: 8) {
        ForEach(choices) { option in
          OptionButton(title: option.label, hint: option.hint, isBestGuess: option.id == question.bestOptionId) {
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
    if question.transaction != nil {
      Button("View transaction", systemImage: "doc.text.magnifyingglass") { actions.viewTransaction(question) }
    }
  }
}
