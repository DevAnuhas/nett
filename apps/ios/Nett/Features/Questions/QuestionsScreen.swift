import NettKit
import SwiftUI

/// Questions (web `/questions`, D-049, D-053): "Teach nett: <taught> of <total> merchants", the
/// merchant groups as cards (one tap files each), then every other question "One at a time".
/// `focus` (a `?q=<id>` link) scrolls to that question and highlights it.
struct QuestionsScreen: View {
  var focus: String? = nil

  var body: some View {
    WithQuestionsModel { model in
      QuestionsList(model: model, focus: focus)
    }
  }
}

private struct QuestionsList: View {
  let model: QuestionsModel
  let focus: String?

  @Environment(UndoCenter.self) private var undo
  @Environment(Router.self) private var router
  @Environment(AppServices.self) private var services
  @Environment(\.recurringCharges) private var recurring
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var flow = QuestionFlow()
  @State private var located: QuestionFocus?
  @State private var highlighted: String?

  private var actions: QuestionActions {
    QuestionActions(model: model, flow: flow, undo: undo, router: router)
  }

  private var today: LocalDate { LocalDate(containing: .now, in: .current) }

  var body: some View {
    ScrollViewReader { proxy in
      PaletteList {
        content(proxy)
      }
      .listStyle(.insetGrouped)
      .animation(reduceMotion ? nil : .snappy, value: model.groups.map(\.key))
      .animation(reduceMotion ? nil : .snappy, value: model.singles.map(\.id))
      .navigationTitle("Questions")
      .refreshable { await refreshQuestions() }
      .task { await refreshQuestions() }
      .task(id: focus) { await reveal(focus, proxy: proxy) }
      .task(id: highlighted) { await fadeHighlight() }
      .questionFlows(actions)
    }
  }

  @ViewBuilder private func content(_ proxy: ScrollViewProxy) -> some View {
    if model.queue == nil {
      switch model.phase {
      case .failed(let error):
        Section {
          LoadFailedView(title: "Questions did not load", message: error.userMessage) { await refreshQuestions() }
        }
      default:
        placeholder
      }
    } else {
      loaded(proxy)
    }
  }

  /// Sample rows under a placeholder while the first read runs (synthetic data, never shown).
  private static let placeholderQuestions = Array(SampleData.reviewQueue.singles.prefix(3))

  private var placeholder: some View {
    Section {
      ForEach(Self.placeholderQuestions) { question in
        SingleQuestionView(question: question, isPending: true, actions: actions)
      }
    }
    .redacted(reason: .placeholder)
    .accessibilityLabel("Loading questions")
  }

  @ViewBuilder private func loaded(_ proxy: ScrollViewProxy) -> some View {
    switch located {
    case .missed(let message)?:
      // Answered, dismissed or gone: done, so a checkmark.
      Section {
        Label(message, systemImage: "checkmark.circle").font(.subheadline)
      }
    case .unreadable(let message)?:
      // Nothing is known about it: a problem, with Try again.
      Section {
        VStack(alignment: .leading, spacing: 8) {
          Label(message, systemImage: "exclamationmark.triangle").font(.subheadline)
          RetryButton { await reveal(focus, proxy: proxy) }
        }
      }
    default:
      EmptyView()
    }

    if case .failed = model.phase {
      Section {
        Label(RefreshText.failed, systemImage: "wifi.exclamationmark")
          .font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
    }

    // The intro and "Teach Nett" in one section: as two clear sections they left a double gap.
    Section {
      VStack(alignment: .leading, spacing: 16) {
        Text(QuestionText.pageIntro).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        if model.showsGroupSection { progressHeader }
      }
    }
    .listRowBackground(Color.clear)

    if model.showsGroupSection {
      if model.groups.isEmpty {
        Section {
          Label(QuestionText.allTaught, systemImage: "checkmark.seal")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      ForEach(model.groups) { group in
        Section {
          GroupCardView(
            group: group, today: today, isPending: model.isPending(group.key), actions: actions,
            merchantLogo: MerchantLogo(
              merchant: group.sample.first?.merchant, logos: model.merchantLogos, webURL: services.config.webURL))
        }
        .id(group.key)
        .listRowBackground(rowBackground(highlighted: highlighted == group.key))
      }
    }

    if let recurring, !recurring.suggestions.isEmpty {
      RecurringQuestionsSection(model: recurring, today: today)
    }

    if model.isAllAnswered && recurring?.suggestions.isEmpty != false {
      Section {
        ContentUnavailableView {
          Label(QuestionText.allAnsweredTitle, systemImage: "checkmark.circle")
        } description: {
          Text(QuestionText.allAnswered)
        }
      }
    } else if !model.singles.isEmpty {
      Section {
        ForEach(model.singles) { question in
          singleRow(question)
        }
      } header: {
        // As on the web: named "One at a time" when groups are shown, plain otherwise.
        if model.showsGroupSection { Text(QuestionText.singlesTitle) }
      }
    }
  }

  private func refreshQuestions() async {
    async let recurringRefresh: Void = recurring?.load() ?? ()
    let owner = await services.sessions.identity
    await SessionIdentity.$required.withValue(owner) { await model.load() }
    if let owner, !Task.isCancelled {
      await model.loadMerchantLogos(sessions: services.sessions, owner: owner)
    }
    await recurringRefresh
  }

  /// "Teach nett: 3 of 9 merchants" with a thin bar; it stays at all taught after the last group.
  private var progressHeader: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(model.progress.map(QuestionText.progress) ?? QuestionText.teachTitle)
        .font(.title3.weight(.semibold))
        .monospacedDigit()
        .accessibilityAddTraits(.isHeader)
      if let progress = model.progress, progress.total > 0 {
        ProgressView(value: Double(progress.taught), total: Double(progress.total))
          .tint(Color.palette.accent)
          .accessibilityHidden(true)
      }
    }
    .accessibilityElement(children: .combine)
  }

  private func singleRow(_ question: QuestionCard) -> some View {
    let best = QuestionChoices.swipeAnswer(question)
    let other = QuestionChoices.split(question.options).other
    return SingleQuestionView(question: question, isPending: model.isPending(question.id), actions: actions)
      .id(question.id)
      .listRowBackground(rowBackground(highlighted: highlighted == question.id))
      .swipeActions(edge: .leading, allowsFullSwipe: QuestionChoices.allowsFullSwipe(question)) {
        if let best {
          Button(best.label) { actions.choose(question, best) }.tint(Color.palette.swipeAccent)
        }
      }
      .swipeActions(edge: .trailing) {
        if other != nil {
          Button("Something else") { actions.somethingElse(question) }.tint(.gray)
        }
      }
      .contextMenu {
        QuestionMenuItems(question: question, actions: actions)
      }
      .accessibilityActions {
        QuestionMenuItems(question: question, actions: actions)
      }
  }

  private func rowBackground(highlighted: Bool) -> some View {
    Color.palette.card.overlay {
      if highlighted {
        RoundedRectangle(cornerRadius: 10).strokeBorder(Color.palette.accent, lineWidth: 2)
      }
    }
  }

  /// A link: read the queue if needed, scroll to the question or its group, highlight it a moment
  /// (`fadeHighlight`). Returns once it has landed, so Try again's spinner lasts only that long.
  private func reveal(_ focus: String?, proxy: ScrollViewProxy) async {
    guard let focus else { return }
    let found = await model.locate(focus)
    located = found
    let target: String? =
      switch found {
      case .single(let id): id
      case .group(let key): key
      default: nil
      }
    guard let target else { return }
    withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(target, anchor: .top) }
    highlighted = target
    AccessibilityNotification.Announcement("The question you opened").post()
  }

  /// The highlight goes after a moment; a newer one restarts the moment (`.task(id: highlighted)`).
  private func fadeHighlight() async {
    guard highlighted != nil else { return }
    try? await Task.sleep(for: .seconds(3))
    guard !Task.isCancelled else { return }
    highlighted = nil
  }
}

#Preview("Questions") {
  NavigationStack { QuestionsScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
}

#Preview("Questions, dark, focused") {
  NavigationStack { QuestionsScreen(focus: SampleData.reviewQueue.singles.last?.id) }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .preferredColorScheme(.dark)
}

#Preview("Questions, largest text") {
  NavigationStack { QuestionsScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}

#Preview("Questions, offline") {
  let api = MockNettAPI.preview()
  NavigationStack { QuestionsScreen() }
    .environment(AppServices.preview(api: api))
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .task { await api.failNext(with: .offline) }
}
