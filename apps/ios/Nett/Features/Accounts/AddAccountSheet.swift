import NettKit
import SwiftUI

/// Add a bank account, credit card or wallet (web `components/onboarding/add-account.tsx`): the
/// kind, the bank or wallet from a searchable picker, a name, card ending and account number (or a
/// wallet's currency), and an optional starting balance. Refusals are the web's; the button names
/// the outcome ("Add Everyday account"). The form is the preview (trust rule 2). The name's return
/// key moves on to the card ending (`chainedField`), the number pads get Next and Done above them
/// (`keyboardFieldBar`), and the button stays above the keyboard.
struct AddAccountSheet: View {
  @Environment(AppServices.self) private var services
  private let kind: AddAccountForm.Kind
  private let onAdded: ((AccountSummary) -> Void)?

  init(kind: AddAccountForm.Kind = .bank, onAdded: ((AccountSummary) -> Void)? = nil) {
    self.kind = kind
    self.onAdded = onAdded
  }

  var body: some View {
    AddAccountForm_(api: services.api, kind: kind, onAdded: onAdded)
  }
}

// Named with a trailing underscore: `AddAccountForm` is NettKit's form state.
private struct AddAccountForm_: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var model: AddAccountModel
  @State private var problem: String?
  @State private var added = 0
  @State private var error: APIError?
  @FocusState private var focus: Field?
  let onAdded: ((AccountSummary) -> Void)?

  /// The form's text fields, top to bottom (the keyboard's Next walks them in this order).
  private enum Field: Hashable {
    case name, cardEnding, accountNumber
  }

  init(api: any NettAPI, kind: AddAccountForm.Kind, onAdded: ((AccountSummary) -> Void)?) {
    _model = State(initialValue: AddAccountModel(api: api, kind: kind))
    self.onAdded = onAdded
  }

  /// The bank row's label and value side by side, or the label above the value at accessibility
  /// sizes: side by side on a small phone at the largest size, "Bank" and "Choose a bank" broke
  /// mid-word (review of #117, 10 Dec 2026). A chosen bank's logo goes above its name the same way.
  private var institutionLayout: AnyLayout {
    typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(spacing: 12))
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          Picker("Type", selection: kindBinding) {
            ForEach(AddAccountForm.Kind.allCases) { Text($0.label).tag($0) }
          }
          .pickerStyle(.segmented)
        }
        Section {
          let copy = InstitutionSearch.copy(model.form.kind.institutionKind)
          NavigationLink {
            InstitutionPicker(kind: model.form.kind.institutionKind, options: model.options, state: model.list.state,
              needsLoad: model.list.needsLoad, retry: model.load, selection: $model.form.bankCode)
              .onAppear(perform: putKeyboardAway)
          } label: {
            institutionLayout {
              if let chosen = model.chosen {
                InstitutionLogo(code: chosen.code, name: chosen.name, shortCode: chosen.shortCode)
                Text(chosen.name)
              } else {
                Text(copy.label)
                if !typeSize.isAccessibilitySize { Spacer() }
                Text(copy.choose).foregroundStyle(Color.palette.textMuted)
              }
            }
          }
          .accessibilityLabel(model.chosen.map { "\(copy.label), \($0.name)" } ?? "\(copy.label), \(copy.choose)")
          .accessibilityIdentifier("add-account-institution")
        } footer: {
          if let error = model.loadError { Text(error.userMessage).foregroundStyle(Color.palette.danger) }
        }
        Section {
          // The label stays beside the field (owner's editable-row rule; UX audit, 9 Dec 2026: the name had
          // only a section header).
          LabeledFieldRow("Account name") {
            TextField("Account name", text: $model.form.name, prompt: Text(model.form.kind.namePlaceholder))
              .chainedField($focus, .name, order: fields)
          }
        }
        if model.form.kind == .wallet {
          Section {
            Picker("Currency", selection: currencyBinding) {
              Text("Rupees").tag("LKR")
              Text("US dollars").tag("USD")
            }
          }
        } else {
          // Each number has its own visible label and its own helper (owner, 9 Dec 2026: once
          // filled, the two fields could not be told apart). One section each, so each helper sits
          // under its own field.
          Section {
            LabeledFieldRow("Card ending") {
              TextField("Card ending", text: $model.form.cardLast4, prompt: Text("4 digits"))
                .keyboardType(.numberPad)
                .chainedField($focus, .cardEnding, order: fields)
                .accessibilityIdentifier("add-account-card-ending")
            }
          } header: {
            Text("Matching texts and statements")
          } footer: {
            Text("The last 4 digits bank texts show.")
          }
          Section {
            LabeledFieldRow("Account number") {
              TextField("Account number", text: $model.form.accountNumber, prompt: Text("6 to 20 digits"))
                .keyboardType(.numberPad)
                .chainedField($focus, .accountNumber, order: fields)
                .accessibilityIdentifier("add-account-number")
            }
          } footer: {
            Text("As printed on your statements.")
          }
        }
        Section {
          PlacesAmountRow(
            title: model.form.kind.balanceTitle, input: balanceBinding, hint: model.form.kind.balanceHint,
            emptyText: "None", onOpen: putKeyboardAway)
          .accessibilityIdentifier("add-account-starting-balance")
        } footer: {
          Text(model.form.kind.balanceHint)
        }
      }
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: problem, title: model.form.primaryLabel, working: model.isSaving) {
          Task { await submit() }
        }
      }
      .keyboardFieldBar($focus, order: fields)
      .navigationTitle("Add account")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.accessibilityIdentifier("sheet-cancel") }
      }
      .placesErrorAlert($error)
      .sensoryFeedback(.success, trigger: added)
      .task { await model.load() }
    }
  }

  /// The text fields shown for this kind: a wallet has no numbers.
  private var fields: [Field] {
    model.form.kind == .wallet ? [.name] : [.name, .cardEnding, .accountNumber]
  }

  /// Run as the bank picker or the starting balance's keypad page opens, before the form is
  /// covered: the number pad leaves with the form, instead of riding over the next page and coming
  /// back on top of the form (and over its button) on the way back (owner, 9 Dec 2026). The bar
  /// also clears focus when the form disappears, for any other way out.
  private func putKeyboardAway() {
    focus = nil
  }

  private var kindBinding: Binding<AddAccountForm.Kind> {
    Binding(get: { model.form.kind }, set: { model.form.setKind($0) })
  }

  private var currencyBinding: Binding<String> {
    Binding(get: { model.form.walletCurrency }, set: { model.form.setWalletCurrency($0) })
  }

  private var balanceBinding: Binding<AmountInput> {
    Binding(get: { model.form.startingBalance }, set: { model.form.setStartingBalance($0) })
  }

  private func submit() async {
    switch model.form.validate() {
    case .failure(let refused):
      problem = refused.message
    case .success(let input):
      problem = nil
      do throws(APIError) {
        let account = try await model.create(input)
        added += 1
        AccessibilityNotification.Announcement("\(account.name) added").post()
        onAdded?(account)
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

/// The native bank or wallet picker (D-050, ARCHITECTURE §10): a searchable list whose rows are the
/// logo and the full name, read by VoiceOver as the name. No catalog code and no support level
/// (owner, 9 Dec 2026: every bank, card and wallet gets the same features). Search still matches
/// the start of any word of the name, short code or an alias, exactly like the web. No default
/// bank: nothing is chosen until a row is tapped. While the list is empty it says why: loading, or
/// the reason it couldn't load with Try again (UX audit, 9 Dec 2026: it spun for good after a failure).
/// When nothing is read and nothing is reading (`InstitutionList.needsLoad`: pushing the picker
/// cancelled the sheet's read), it starts the read itself, so the spinner always has a read behind it.
struct InstitutionPicker: View {
  let kind: InstitutionKind
  let options: [InstitutionView]
  let state: InstitutionListState
  let needsLoad: Bool
  let retry: @MainActor () async -> Void
  @Binding var selection: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var query = ""

  init(
    kind: InstitutionKind, options: [InstitutionView], state: InstitutionListState, needsLoad: Bool,
    retry: @escaping @MainActor () async -> Void, selection: Binding<String?>
  ) {
    self.kind = kind
    self.options = options
    self.state = state
    self.needsLoad = needsLoad
    self.retry = retry
    _selection = selection
  }

  var body: some View {
    let copy = InstitutionSearch.copy(kind)
    let shown = InstitutionSearch.filter(options, query: query)
    PaletteList {
      ForEach(shown) { institution in
        Button {
          selection = institution.code
          dismiss()
        } label: {
          row(institution)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(institution.name)
        .accessibilityAddTraits(selection == institution.code ? [.isButton, .isSelected] : .isButton)
      }
    }
    .overlay {
      if shown.isEmpty {
        switch (options.isEmpty, state) {
        case (true, .loading):
          ProgressView(InstitutionSearch.loading)
        case (true, .failed(let message)):
          LoadFailedView(title: copy.loadFailed, message: message, retry: retry)
        default:
          if !query.isEmpty { ContentUnavailableView(copy.none(query), systemImage: "magnifyingglass") }
        }
      }
    }
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: copy.search)
    .navigationTitle(copy.choose)
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: needsLoad, initial: true) { _, needed in
      // Its own task, not the picker's: a `.task` here would be cancelled as the picker closes,
      // leaving the list as stranded as before.
      if needed { Task { await retry() } }
    }
  }

  /// The logo beside the name, or above it at accessibility sizes: beside it, the logo's column left
  /// one long word too little room and it broke mid-word ("Citiban-k", small phone at the largest
  /// text, 10 Dec 2026). The checkmark stays on the logo's line.
  @ViewBuilder private func row(_ institution: InstitutionView) -> some View {
    let logo = InstitutionLogo(code: institution.code, name: institution.name, shortCode: institution.shortCode)
    let name = Text(institution.name).foregroundStyle(Color.palette.textPrimary)
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 6) {
        HStack {
          logo
          Spacer()
          checkmark(institution)
        }
        name
      }
    } else {
      HStack(spacing: 12) {
        logo
        name
        Spacer()
        checkmark(institution)
      }
    }
  }

  @ViewBuilder private func checkmark(_ institution: InstitutionView) -> some View {
    if selection == institution.code {
      Image(systemName: "checkmark").foregroundStyle(Color.palette.accent).accessibilityHidden(true)
    }
  }
}

#Preview("Add account") {
  AddAccountSheet().placesPreview()
}

#Preview("Add wallet, dark") {
  AddAccountSheet(kind: .wallet).placesPreview().preferredColorScheme(.dark)
}

#Preview("Add account, largest text") {
  AddAccountSheet().placesPreview().dynamicTypeSize(.accessibility5)
}

#Preview("Bank picker") {
  @Previewable @State var code: String? = "combank"
  NavigationStack {
    InstitutionPicker(
      kind: .bank, options: SampleData.institutions.filter { $0.kind == .bank }, state: .loaded, needsLoad: false, retry: {},
      selection: $code)
  }
}

#Preview("Bank picker, couldn't load") {
  @Previewable @State var code: String?
  NavigationStack {
    InstitutionPicker(
      kind: .bank, options: [], state: .failed("You're offline. Check your connection."), needsLoad: false, retry: {},
      selection: $code)
  }
}
