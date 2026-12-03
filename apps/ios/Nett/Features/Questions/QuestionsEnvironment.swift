import NettKit
import SwiftUI

// The one QuestionsModel per signed-in session (NettKit's shared queue + overlay). The shell creates
// it and injects it once above the tabs:
//
//     let questions = QuestionsModel(api: services.api)
//     TabView { ... }.questionsModel(questions)
//     .badge(questions.badgeCount)   // on the Questions tab
//
// so Home's card, the Questions tab and its badge show the same answers at the same moment. Until
// it does (or in previews), each screen makes its own.

extension EnvironmentValues {
  @Entry var questionsModel: QuestionsModel? = nil
}

extension View {
  /// Shares one QuestionsModel with every screen below (Home's card, Questions, the badge).
  func questionsModel(_ model: QuestionsModel) -> some View {
    environment(\.questionsModel, model)
  }
}

/// Hands its content the shared QuestionsModel, or one of its own when none was injected.
struct WithQuestionsModel<Content: View>: View {
  @ViewBuilder let content: (QuestionsModel) -> Content
  @Environment(\.questionsModel) private var shared
  @Environment(AppServices.self) private var services
  @State private var own: QuestionsModel?

  var body: some View {
    if let model = shared ?? own {
      content(model)
    } else {
      Color.clear.onAppear { own = QuestionsModel(api: services.api) }
    }
  }
}

extension View {
  /// The alert for a failed answer or Undo, in the error's own words.
  func questionsProblemAlert(_ model: QuestionsModel) -> some View {
    alert(
      model.problem.map(QuestionText.problemTitle) ?? "",
      isPresented: Binding(get: { model.problem != nil }, set: { if !$0 { model.clearProblem() } }),
      presenting: model.problem
    ) { _ in
      Button("OK", role: .cancel) { model.clearProblem() }
    } message: { problem in
      Text(problem.userMessage)
    }
  }
}
