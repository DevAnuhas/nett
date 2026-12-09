import NettKit
import SwiftUI

/// Home (the web's phone Home, `apps/web/src/app/(app)/page.tsx`): Safe to spend today, the open
/// questions answerable in place, the accounts in Everyday and Savings & investments, and This
/// cycle at a glance. Each part says its own loading and error state; pull to refresh reads again.
struct HomeScreen: View {
  var body: some View {
    WithQuestionsModel { questions in
      HomeModelHost(questions: questions)
    }
  }
}

/// Makes Home's view model once (it needs the services from the environment).
private struct HomeModelHost: View {
  let questions: QuestionsModel
  @Environment(AppServices.self) private var services
  @State private var model: HomeModel?

  var body: some View {
    if let model {
      HomeList(model: model, questions: questions)
    } else {
      Color.palette.page.onAppear {
        model = HomeModel(api: services.api, snapshots: .app(services), sessions: services.sessions)
      }
    }
  }
}

private struct HomeList: View {
  let model: HomeModel
  let questions: QuestionsModel

  @Environment(UndoCenter.self) private var undo
  @Environment(Router.self) private var router
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var flow = QuestionFlow()
  @State private var showsHeroDetail = false

  private var actions: QuestionActions {
    QuestionActions(model: questions, flow: flow, undo: undo, router: router)
  }

  var body: some View {
    List {
      greeting
      if let content = model.content {
        sections(content)
      } else if case .failed(let error) = model.phase {
        failed(error)
      } else {
        sections(Self.placeholder)
          .redacted(reason: .placeholder)
          .disabled(true)
          .accessibilityLabel("Loading Home")
      }
    }
    .listStyle(.insetGrouped)
    // The greeting stands where the other tabs' large titles do: the bar above it is empty, so the
    // grouped list's own top margin would leave a second gap under it.
    .contentMargins(.top, 0, for: .scrollContent)
    .scrollContentBackground(.hidden)
    .background(Color.palette.page)
    .animation(reduceMotion ? nil : .snappy, value: questions.badgeCount)
    // The greeting is the page's heading (`greeting` above), so the bar shows no title: UIKit's
    // large title is one line and would cut a long name short (owner, UI4). The title is kept
    // for the back button's menu.
    .navigationTitle(model.content?.greeting.text ?? GreetingHeading.untilLoaded)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(removing: .title)
    .refreshable { await refresh() }
    .task { await refresh() }
    .questionFlows(actions)
  }

  /// Home and the questions are read side by side; each fails on its own.
  private func refresh() async {
    async let home: Void = model.load()
    async let queue: Void = questions.load()
    _ = await (home, queue)
  }

  /// The page's heading: the greeting once Home has loaded, "Home" until then (as the bar's title
  /// said before), in the large title's place and style, wrapping instead of truncating.
  private var greeting: some View {
    Section {
      GreetingHeading(model.content?.greeting)
        .padding(.top, -Self.greetingLift)
        .foregroundStyle(Color.palette.textPrimary)
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
    }
    .listSectionSpacing(.compact)
  }

  /// With the list's own top margin removed (`contentMargins` above), the greeting's capitals sit
  /// this far under the line of the other tabs' large titles (measured on an iPhone 14 Pro, where
  /// the greeting was 38 pt lower before; owner, 9 Dec 2026). Only empty leading is given up.
  private static let greetingLift: CGFloat = 4

  /// Sample content under a placeholder while the first read runs (synthetic data, never shown).
  private static let placeholder = HomeContent(home: SampleData.home, now: SampleData.now)

  @ViewBuilder private func sections(_ content: HomeContent) -> some View {
    hero(content)
    if let error = model.refreshError {
      refreshProblem(error)
    }
    questionsSection(content)
    accounts(content)
    if let cycle = content.cycle {
      thisCycle(cycle)
    }
  }

  // MARK: Failure

  private func failed(_ error: APIError) -> some View {
    Section {
      ContentUnavailableView {
        Label("Home did not load", systemImage: "exclamationmark.triangle")
      } description: {
        Text(error.userMessage)
      } actions: {
        Button("Try again") { Task { await refresh() } }.buttonStyle(.nettSecondary)
      }
    }
  }

  private func refreshProblem(_ error: APIError) -> some View {
    Section {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        Label("Couldn't refresh. \(error.userMessage)", systemImage: "wifi.exclamationmark")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
        Spacer(minLength: 0)
        Button("Try again") { Task { await refresh() } }
          .buttonStyle(.borderless)
          .tint(Color.palette.accent)
      }
    }
  }

  // MARK: Hero

  @ViewBuilder private func hero(_ content: HomeContent) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 8) {
        switch content.hero {
        case .noBasis:
          Text("Safe to spend today").font(.subheadline).foregroundStyle(Color.palette.textMuted)
          Text("—")
            .font(.system(.largeTitle, design: .rounded, weight: .bold))
            .foregroundStyle(Color.palette.textMuted)
            .accessibilityHidden(true)
          Text(HeroText.noBasis).foregroundStyle(Color.palette.textMuted)
          Button("Add an account") { router.open(.addAccount) }
            .buttonStyle(.nettSecondary)
            .tint(Color.palette.accent)
        case .figure(let today, let overBy, let subline, _):
          VStack(alignment: .leading, spacing: 4) {
            Text("Safe to spend today").font(.subheadline).foregroundStyle(Color.palette.textMuted)
            MoneyText(money: today)
              .font(.system(.largeTitle, design: .rounded, weight: .bold))
              .minimumScaleFactor(0.6)
              .lineLimit(1)
          }
          .accessibilityElement(children: .combine)
          .accessibilityAddTraits(.isHeader)
          if let overBy {
            Text(HeroText.overBy(overBy))
              .speakingAmounts(of: HeroText.overBy(overBy))
              .font(.subheadline.weight(.medium))
              .monospacedDigit()
              .foregroundStyle(Color.palette.status(HeroText.overByRole))
          }
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(subline.facts)
              .speakingAmounts(of: subline.facts)
              .font(.subheadline)
              .monospacedDigit()
              .foregroundStyle(Color.palette.textMuted)
            Button {
              showsHeroDetail.toggle()
            } label: {
              Image(systemName: showsHeroDetail ? "info.circle.fill" : "info.circle")
                .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
            .tint(Color.palette.accent)
            .accessibilityLabel("How this is worked out")
            .accessibilityValue(showsHeroDetail ? "Shown" : "Hidden")
          }
          if showsHeroDetail {
            Text(subline.detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
              .speakingAmounts(of: subline.detail)
          }
        }
      }
      .padding(.vertical, 4)
    }
  }

  // MARK: Questions

  @ViewBuilder private func questionsSection(_ content: HomeContent) -> some View {
    Section {
      if questions.queue == nil {
        if case .failed(let error) = questions.phase {
          VStack(alignment: .leading, spacing: 8) {
            Text(error.userMessage).font(.subheadline).foregroundStyle(Color.palette.textMuted)
            Button("Try again") { Task { await questions.load() } }.buttonStyle(.nettSecondary)
          }
        } else {
          ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading questions")
        }
      } else if let group = questions.groups.first {
        GroupCardView(group: group, today: content.today, isPending: questions.isPending(group.key), actions: actions)
      } else if let question = questions.singles.first {
        SingleQuestionView(question: question, isPending: questions.isPending(question.id), actions: actions)
          .contextMenu { QuestionMenuItems(question: question, actions: actions) }
          .accessibilityActions { QuestionMenuItems(question: question, actions: actions) }
      } else {
        VStack(alignment: .leading, spacing: 4) {
          Label(QuestionText.homeEmptyTitle, systemImage: "checkmark.circle")
            .labelStyle(.inlineIcon)
            .font(.headline)
            .foregroundStyle(Color.palette.accent)
          Text(QuestionText.homeEmpty).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
        .accessibilityElement(children: .combine)
      }
    } header: {
      HStack {
        Text(QuestionText.homeTitle(count: questions.badgeCount))
        Spacer()
        if questions.badgeCount > 1 {
          Button("See all") { router.open(.questions(focus: nil)) }
            .buttonStyle(.borderless)
            .tint(Color.palette.accent)
            .textCase(nil)
        }
      }
    }
  }

  // MARK: Accounts

  @ViewBuilder private func accounts(_ content: HomeContent) -> some View {
    if content.hasNoAccounts {
      Section("Accounts") {
        VStack(alignment: .leading, spacing: 8) {
          Text("No accounts yet").font(.headline)
          Text("Import a bank statement. Nett sets up the account and verifies every balance to the cent.")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
          PrimaryButton("Import a statement", systemImage: "square.and.arrow.down", fillsWidth: false) {
            router.open(.importFile)
          }
        }
        .padding(.vertical, 4)
      }
    }
    ForEach(content.accountGroups) { group in
      Section {
        ForEach(group.rows) { row in
          Button {
            router.open(.account(id: row.id))
          } label: {
            HomeAccountRowView(row: row)
          }
          .buttonStyle(.plain)
          if row.offersImport {
            Button("Import a statement to see the balance") { router.open(.importFile) }
              .font(.subheadline)
              .tint(Color.palette.accent)
          }
        }
      } header: {
        HStack(alignment: .firstTextBaseline) {
          Text(group.title)
          Spacer()
          VStack(alignment: .trailing, spacing: 0) {
            ForEach(group.totals, id: \.currency) { total in
              MoneyText(money: total).accessibilityLabel("Total \(total.spokenDescription)")
            }
          }
          .textCase(nil)
        }
      } footer: {
        if let note = group.leftOutNote { Text(note) }
      }
    }
  }

  // MARK: This cycle

  private func thisCycle(_ cycle: CycleSummary) -> some View {
    Section {
      Button {
        router.open(.spending)
      } label: {
        HomeLinkLabel {
          Text("Spent").foregroundStyle(Color.palette.textPrimary)
          Spacer(minLength: 8)
          MoneyText(money: cycle.spent).font(.title3.weight(.semibold))
        }
      }
      if let remaining = cycle.remaining {
        Button {
          router.open(.plan)
        } label: {
          HomeLinkLabel {
            Text("Left this cycle").foregroundStyle(Color.palette.textPrimary)
            Spacer(minLength: 8)
            MoneyText(money: remaining)
          }
        }
      }
      if cycle.rows.isEmpty {
        Text(CycleSummary.nothingSpent).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
      ForEach(cycle.rows) { row in
        Button {
          // A category row opens its payments; anything else (none here today) the Spending screen.
          router.open(.timelineFiltered(TimelineScope(.category, id: row.id, name: row.label)))
        } label: {
          HomeLinkLabel { CycleRowView(row: row) }
        }
      }
      if let more = cycle.moreText {
        Button(more) { router.open(.spending) }
          .font(.subheadline)
          .tint(Color.palette.accent)
      }
    } header: {
      HStack {
        Text("This cycle")
        Spacer()
        Text(cycle.since).textCase(nil)
      }
    }
  }
}

#Preview("Home") {
  NavigationStack { HomeScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
}

#Preview("Home, dark") {
  NavigationStack { HomeScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .preferredColorScheme(.dark)
}

#Preview("Home, largest text") {
  NavigationStack { HomeScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}

#Preview("Home, shared questions") {
  let services = AppServices.preview()
  NavigationStack { HomeScreen() }
    .questionsModel(QuestionsModel(api: services.api))
    .environment(services)
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
}

#Preview("Home, offline") {
  let api = MockNettAPI.preview()
  NavigationStack { HomeScreen() }
    .environment(AppServices.preview(api: api))
    .environment(Router())
    .undoSnackbarHost(UndoCenter())
    .task {
      await api.failNext(with: .offline)
      await api.failNext(with: .offline)
    }
}
