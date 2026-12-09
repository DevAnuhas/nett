import NettKit
import SwiftUI

/// What the "Something else" sheet files.
enum SomethingElseAnswer {
  /// A category, income source, person or own account; `remember` saves the rule.
  case place(PickerTab, PickerPlace, remember: Bool)
  /// Money in from a one-off sale (never a rule).
  case assetSale
  /// It didn't happen (never a rule).
  case void(VoidReason)
  /// Filed from a proposal they confirmed: worked out from their words (docs/ai.md §5), or a
  /// remembered split (§7); `source` says which, for the snackbar.
  case explained(ConfirmResult, source: ExplainModel.Source)
  /// Closed while Confirm's answer was lost: it may have been filed, so the list is read again.
  case unconfirmed
  /// Closed after the remembered split the card offered was refused: nothing was written, and the
  /// list is read again so the card stops offering it.
  case outOfDate
}

/// File a question under anything: a category or income source, a person, an own account, or
/// void it. A group is filed only where a rule can follow, and its rule is always saved (the web's
/// `SomethingElseSheet`).
struct SomethingElseSheet: View {
  let target: PickerTarget
  let onFile: (SomethingElseAnswer) -> Void

  @Environment(AppServices.self) private var services
  @Environment(\.dismiss) private var dismiss
  @State private var tab: PickerTab
  @State private var query = ""
  @State private var remember = true
  @State private var voidReason: VoidReason?
  /// The reason chosen, waiting for the void confirmation (the same one a card's void answer asks).
  @State private var confirmingVoid: VoidReason?
  @State private var lists: Lists = .loading
  /// "Something else" in the person's own words, for a question about one payment (docs/ai.md §5).
  @State private var explain: ExplainModel?

  private enum Lists {
    case loading
    case loaded(PickerData)
    case failed(APIError)
  }

  init(target: PickerTarget, onFile: @escaping (SomethingElseAnswer) -> Void) {
    self.target = target
    self.onFile = onFile
    _tab = State(initialValue: target.tabs.first ?? .category)
  }

  var body: some View {
    NavigationStack {
      PaletteList {
        if let explain {
          ExplainSection(model: explain)
        }
        // While Confirm runs, or once it may have written, the lists and Void can't file the question
        // a second way: that would race Confirm and lose its Undo.
        Group {
          Section {
            Text(target.prompt).font(.subheadline).foregroundStyle(Color.palette.textMuted)
            Picker("File it as", selection: $tab) {
              ForEach(target.tabs) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
          }
          if tab == .void {
            voidSection
          } else {
            // Above the rows, which file at one tap: under a long list the switch was off-screen,
            // so people saved a rule they never saw offered.
            ruleSection
            placesSection
          }
        }
        .disabled(explain?.holdsSheet == true)
      }
      .navigationTitle("Something else")
      .navigationBarTitleDisplayMode(.inline)
      .pickerSearch($query, tab: tab)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          // Once Confirm wrote it, closing hands the result back once (the list catches up, Undo
          // shows); if its answer was lost, the list is read again. The label says which: closing
          // after a filing keeps it, so it never reads "Cancel".
          Button(closeLabel) { close() }
            .disabled(explain?.isConfirming == true)
        }
      }
      // A swipe skips `close()`: while there is an outcome to hand back, or the card's remembered
      // split was refused (the list must be read again), the top-left button is the way out.
      .interactiveDismissDisabled(explain?.closesByButtonOnly == true)
      // Written and the remember offer answered: hand the result back once. Here, not on the
      // section's row, so it fires however far the list is scrolled.
      .onChange(of: explain?.phase, initial: true) { _, phase in
        if case .confirmed(_, nil)? = phase, let explain, let confirmed = explain.handBack() {
          onFile(.explained(confirmed, source: explain.source))
        }
      }
      .task {
        if explain == nil, let question = target.explainable {
          explain =
            if let remembered = target.prefill {
              ExplainModel(api: services.api, questionId: question.id, remembered: remembered)
            } else {
              ExplainModel(api: services.api, questionId: question.id)
            }
        }
        await loadLists()
      }
      .onChange(of: tab) { query = "" }
      .voidConfirmation($confirmingVoid, question: { _ in target.singleQuestion }) { reason in onFile(.void(reason)) }
    }
  }

  /// "Done" once Confirm has filed it, "Close" when it may have, else "Cancel" (proposed words).
  private var closeLabel: String {
    if explain?.confirmed != nil { return ExplainModel.doneLabel }
    if explain?.isUnconfirmed == true { return ExplainModel.closeLabel }
    return ExplainModel.cancelLabel
  }

  private func close() {
    switch explain?.close() ?? .nothing {
    case .filed(let confirmed): onFile(.explained(confirmed, source: explain?.source ?? .words))
    case .maybeFiled: onFile(.unconfirmed)
    case .outOfDate: onFile(.outOfDate)
    case .nothing: dismiss()
    }
  }

  // MARK: Places

  @ViewBuilder private var placesSection: some View {
    switch lists {
    case .loading:
      Section { ProgressView("Loading the lists").frame(maxWidth: .infinity) }
    case .failed(let error):
      Section {
        VStack(alignment: .leading, spacing: 8) {
          Text("Lists did not load").font(.headline)
          Text(error.userMessage).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          RetryButton { await loadLists() }
        }
      }
    case .loaded(let data):
      if tab == .income, !target.alwaysRule, query.isEmpty {
        Section {
          Button {
            onFile(.assetSale)
          } label: {
            choiceLabel(AssetSaleChoice.label, hint: AssetSaleChoice.hint)
          }
        }
      }
      let places = data.places(for: tab, matching: query)
      Section {
        if places.isEmpty {
          Text(tab.emptyText(searching: query)).foregroundStyle(Color.palette.textMuted)
        }
        ForEach(places) { place in
          Button {
            onFile(.place(tab, place, remember: remember))
          } label: {
            HStack {
              Text(place.name).foregroundStyle(Color.palette.textPrimary)
              Spacer()
              RowChevron()
            }
            .frame(minHeight: 32)
          }
          .accessibilityHint("Files it as \(place.name)")
        }
      }
    }
  }

  /// "Remember for SAMPLE CAFE" (one question) or the note that a group's rule is always saved.
  @ViewBuilder private var ruleSection: some View {
    if let note = target.alwaysRuleNote {
      Section { Text(note).font(.footnote).foregroundStyle(Color.palette.textMuted) }
    } else if let subject = target.ruleSubject {
      Section {
        Toggle(isOn: $remember) {
          VStack(alignment: .leading, spacing: 2) {
            Text("Remember for \(subject)")
            Text("Saved as a rule, so the same question does not come back. You can undo it.")
              .font(.footnote).foregroundStyle(Color.palette.textMuted)
          }
        }
      }
    }
  }

  // MARK: Void

  /// A reason, then "Void it" opens the confirmation every void in Questions shares, naming the
  /// payment and stating the consequence (trust rule 3).
  @ViewBuilder private var voidSection: some View {
    Section {
      ForEach(VoidReason.allCases) { reason in
        Button {
          voidReason = reason
        } label: {
          HStack {
            choiceLabel(reason.label, hint: reason.hint)
            Spacer()
            if voidReason == reason {
              Image(systemName: "checkmark").foregroundStyle(Color.palette.accent)
            }
          }
        }
        .accessibilityAddTraits(voidReason == reason ? .isSelected : [])
      }
    } footer: {
      Text(VoidReason.consequence)
    }
    Section {
      Button(role: .destructive) {
        confirmingVoid = voidReason
      } label: {
        Text("Void it").frame(maxWidth: .infinity)
      }
      .actionTone(.destructive)
      .disabled(voidReason == nil)
    }
  }

  private func choiceLabel(_ title: String, hint: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).foregroundStyle(Color.palette.textPrimary)
      Text(hint).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
  }

  private func loadLists() async {
    if case .loaded = lists { return }
    lists = .loading
    do {
      lists = .loaded(PickerData(try await services.api.accounts()))
    } catch {
      lists = .failed((error as? APIError) ?? .server(String(describing: error)))
    }
  }
}

extension View {
  /// The list's search field, on the lists that have one (`PickerTab.isSearchable`): Didn't happen
  /// offers two reasons, so an empty search field there only invited typing into nothing.
  @ViewBuilder fileprivate func pickerSearch(_ query: Binding<String>, tab: PickerTab) -> some View {
    if tab.isSearchable {
      searchable(text: query, placement: .navigationBarDrawer(displayMode: .always), prompt: tab.searchPrompt)
    } else {
      self
    }
  }
}
