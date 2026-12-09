import NettKit
import SwiftUI

/// Rules (web `/rules`): every rule files transactions the way you answered once. Each shows its
/// summary, how often it filed and when; "Undo rule" asks first, saying how many payments go back
/// to Questions, then reports the server's count. Undone rules are listed apart.
struct RulesScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    RulesList(api: services.api)
  }
}

private struct RulesList: View {
  @Environment(Router.self) private var router
  @State private var model: RulesModel
  @State private var confirming: RuleView?
  @State private var undone = 0
  @State private var error: APIError?

  init(api: any NettAPI) {
    _model = State(initialValue: RulesModel(api: api))
  }

  var body: some View {
    let today = PlacesFormat.today()
    let zone = TimeZone.current
    PaletteList {
      if let result = model.lastResult {
        Section {
          Label(result, systemImage: "checkmark.circle")
            .foregroundStyle(Color.palette.textPrimary)
          if model.lastSentToQuestions {
            PlacesRowButton {
              model.clearLastResult()
              router.open(.questions(focus: nil))
            } label: {
              Text("Go to Questions").foregroundStyle(Color.palette.accent)
            }
          }
        }
      }
      Section {
        Text("Every rule files transactions the way you answered once. Undo one and what it filed comes back to Questions.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      if model.hasLoaded && model.rules.isEmpty {
        // A section of the list, under the intro: an overlay drew it over the intro.
        Section {
          ContentUnavailableView(
            "No rules yet", systemImage: "wand.and.stars",
            description: Text("When you answer a question, Nett remembers the answer as a rule so the same question does not come back."))
        }
        .listRowBackground(Color.clear)
      }
      if !model.active.isEmpty {
        Section("Active") {
          ForEach(model.active) { rule in
            ActiveRuleRow(rule: rule, today: today, zone: zone, undoing: model.undoingId == rule.id) {
              confirming = rule
            }
            .swipeActions(edge: .trailing) {
              Button(RuleWording.confirmButton, role: .destructive) { confirming = rule }
            }
            .accessibilityAction(named: RuleWording.confirmButton) { confirming = rule }
          }
        }
      }
      if !model.undone.isEmpty {
        Section {
          ForEach(model.undone) { rule in
            VStack(alignment: .leading, spacing: 4) {
              Text(rule.summary)
              Text(RuleWording.undone(rule, today: today, timeZone: zone))
                .font(.subheadline)
                .foregroundStyle(Color.palette.textMuted)
            }
            .foregroundStyle(Color.palette.textMuted)
            .accessibilityElement(children: .combine)
          }
        } header: {
          Text("Undone")
        } footer: {
          Text("These no longer file anything.")
        }
      }
    }
    .overlay {
      // Only before the first read: nothing else is in the list yet.
      if !model.hasLoaded {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading rules")
        }
      }
    }
    .navigationTitle("Rules")
    .confirmationDialog(
      RuleWording.confirmTitle, isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
      titleVisibility: .visible, presenting: confirming
    ) { rule in
      Button(RuleWording.confirmButton, role: .destructive) { Task { await undo(rule) } }
      Button(RuleWording.keepButton, role: .cancel) {}
    } message: { rule in
      Text(RuleWording.confirmMessage(rule))
    }
    .placesErrorAlert($error)
    .sensoryFeedback(.success, trigger: undone)
    .task { await model.load() }
    .refreshable { await model.load() }
  }

  private func undo(_ rule: RuleView) async {
    do throws(APIError) {
      try await model.undo(rule)
      undone += 1
      if let result = model.lastResult { AccessibilityNotification.Announcement(result).post() }
    } catch {
      self.error = placesShown(error)
    }
  }
}

/// An active rule: summary, track record, origin, and "Undo rule" (also a swipe action).
private struct ActiveRuleRow: View {
  let rule: RuleView
  let today: LocalDate
  let zone: TimeZone
  let undoing: Bool
  let undo: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      VStack(alignment: .leading, spacing: 4) {
        Text(rule.summary)
        Text(RuleWording.usage(rule, today: today, timeZone: zone))
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
        Text(RuleWording.origin(rule, today: today, timeZone: zone))
          .font(.footnote)
          .foregroundStyle(Color.palette.textMuted)
      }
      .accessibilityElement(children: .combine)
      Button(role: .destructive, action: undo) {
        WorkingLabel(RuleWording.confirmButton).frame(minHeight: 32)
      }
      .actionTone(.destructive)
      .buttonStyle(.nettSecondary)
      .buttonWork(.working(when: undoing))
    }
    .padding(.vertical, 4)
  }
}

#Preview("Rules") {
  NavigationStack { RulesScreen() }.placesPreview()
}

#Preview("Rules, dark") {
  NavigationStack { RulesScreen() }.placesPreview().preferredColorScheme(.dark)
}

#Preview("Rules, largest text") {
  NavigationStack { RulesScreen() }.placesPreview().dynamicTypeSize(.accessibility5)
}
