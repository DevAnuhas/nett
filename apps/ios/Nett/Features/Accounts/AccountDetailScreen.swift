import NettKit
import SwiftUI

/// One place: its balance (an investment's value, D-038), how far it is verified, freshness
/// (D-040), how texts and statements find it, recent transactions, Import statement or Count cash,
/// edit, add an alias, and archive.
struct AccountDetailScreen: View {
  let id: String
  @Environment(AppServices.self) private var services

  init(id: String) {
    self.id = id
  }

  var body: some View {
    AccountDetail(id: id, api: services.api)
  }
}

private struct AccountDetail: View {
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.opensAccountEditForPreview) private var opensEditForPreview
  private let api: any NettAPI
  @State private var model: AccountDetailModel
  @State private var sheet: Sheet?
  @State private var confirmingArchive = false
  @State private var archiving = false
  @State private var archived = 0
  @State private var error: APIError?

  private enum Sheet: String, Identifiable {
    case edit, alias, cashCount
    var id: String { rawValue }
  }

  init(id: String, api: any NettAPI) {
    self.api = api
    _model = State(initialValue: AccountDetailModel(accountId: id, api: api))
  }

  var body: some View {
    PaletteList {
      if let account = model.account {
        header(account)
        findSection(account)
        recentSection(account, today: model.today)
        if model.canArchive { archiveSection(account) }
      }
    }
    .overlay {
      if model.account == nil {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading account")
        }
      }
    }
    .safeAreaInset(edge: .bottom) { primaryAction }
    .navigationTitle(model.account?.name ?? "Account")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if model.canEdit {
        ToolbarItem(placement: .primaryAction) { Button("Edit") { sheet = .edit } }
      }
    }
    .onChange(of: model.account?.id, initial: true) { _, loaded in
      // Debug preview only (the screen tour): the Edit sheet, once the account has loaded.
      if opensEditForPreview, loaded != nil, model.canEdit, sheet == nil { sheet = .edit }
    }
    .nettSheet(item: $sheet) { sheet in
      switch sheet {
      case .edit:
        if let account = model.account {
          AccountEditSheet(
            account: account, kind: AccountEditForm(account: account).institutionKind, api: api,
            bankName: model.institution?.name, revealsSpendable: opensEditForPreview
          ) { (patch: UpdateAccountInput) async throws(APIError) -> AccountSummary in
            try await model.save(patch)
          }
        }
      case .alias:
        AddAliasSheet(kinds: model.aliasKinds) { (alias: AccountAliasInput) async throws(APIError) -> String in
          try await model.addAlias(alias)
        }
      case .cashCount:
        CashCountSheet(accountId: model.accountId) { _ in Task { await model.load() } }
      }
    }
    .confirmationDialog(model.archiveTitle, isPresented: $confirmingArchive, titleVisibility: .visible) {
      Button(model.archiveButton, role: .destructive) { Task { await archive() } }
      Button("Keep it", role: .cancel) {}
    } message: {
      Text(model.archiveMessage)
    }
    .placesErrorAlert($error)
    .sensoryFeedback(.success, trigger: archived)
    .task { await model.load() }
    .refreshable { await model.load() }
  }

  @ViewBuilder private func header(_ account: AccountSummary) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 12) {
          InstitutionLogo(
            code: account.bankCode, name: model.institution?.name ?? account.name,
            shortCode: model.institution?.shortCode, kind: account.kind)
          Text(model.detailLine)
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
        if let figure = model.figure { HeaderFigure(figure: figure) }
        if !model.chips.isEmpty {
          FlowLayout {
            ForEach(model.chips, id: \.self) { FreshnessChipView(chip: $0) }
          }
        }
        ForEach(model.verificationLines, id: \.self) { line in
          Text(line).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
        if account.kind == .investment, model.investment != nil {
          Text("The value of its holdings today; what you paid in is in Plan.")
            .font(.footnote)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      .padding(.vertical, 4)
      .accessibilityElement(children: .combine)
      // Not where the screen's primary is already "Import statement" (UX audit, 9 Dec 2026: offered twice).
      if model.offersHeaderImport {
        PlacesRowButton {
          router.open(.importFileFor(accountId: account.id))
        } label: {
          Label("Import a statement to see the balance", systemImage: "doc.badge.plus")
            .foregroundStyle(Color.palette.accent)
        }
      }
    }
  }

  @ViewBuilder private func findSection(_ account: AccountSummary) -> some View {
    if !model.aliasKinds.isEmpty || account.numberMasked != nil {
      Section {
        if let number = account.numberMasked {
          LabeledContent("Number shown", value: number)
        }
        ForEach(model.addedAliases, id: \.self) { alias in
          Label(AliasForm.describe(alias).capitalizedFirst, systemImage: "checkmark.circle")
            .foregroundStyle(Color.palette.textPrimary)
        }
        if !model.aliasKinds.isEmpty {
          Button {
            sheet = .alias
          } label: {
            Label("Add alias", systemImage: "plus.circle")
          }
          .frame(minHeight: 44)
        }
      } header: {
        Text("How texts and statements find it")
      } footer: {
        Text("Nett matches bank SMS by card or account ending, and statements by account number.")
      }
    }
  }

  @ViewBuilder private func recentSection(_ account: AccountSummary, today: LocalDate) -> some View {
    Section("Recent") {
      if model.recent.isEmpty {
        Text("Nothing here yet.").foregroundStyle(Color.palette.textMuted)
      }
      ForEach(model.recent) { item in
        PlacesTransactionRow(item: item, today: today) { router.open(.transaction(id: item.id)) }
      }
      if model.hasMoreRecent {
        PlacesShowOlderButton(loading: model.isLoadingMore, load: model.loadMoreRecent, error: $error)
      }
      if !model.recent.isEmpty {
        PlacesRowButton {
          router.open(.timelineFiltered(TimelineScope(.account, id: account.id, name: account.name)))
        } label: {
          Label("See all in Timeline", systemImage: "list.bullet.rectangle").foregroundStyle(Color.palette.accent)
        }
      }
    }
  }

  @ViewBuilder private func archiveSection(_ account: AccountSummary) -> some View {
    Section {
      // The spinner takes the icon's place while it archives: the row never reflows (trust rule 5).
      Button(role: .destructive) {
        confirmingArchive = true
      } label: {
        WorkingLabel(model.archiveButton, systemImage: "archivebox")
      }
      .actionTone(.destructive)
      .buttonWork(.working(when: archiving))
      .frame(minHeight: 44)
    } footer: {
      Text("Archive an account you closed. Its history stays.")
    }
  }

  /// The screen's one primary action: Import statement for bank places, Count cash for cash. Its
  /// band stops at its own edge: a colour background runs into the safe area by default, and here
  /// that is the space under the floating tab bar, where nothing is drawn (D-126).
  @ViewBuilder private var primaryAction: some View {
    if model.canImportStatement {
      PrimaryButton("Import statement") {
        router.open(model.account.map { .importFileFor(accountId: $0.id) } ?? .importFile)
      }
        .padding(16)
        .background(Color.palette.page, ignoresSafeAreaEdges: [])
    } else if model.isCashPlace {
      PrimaryButton("Count cash") { sheet = .cashCount }
        .padding(16)
        .background(Color.palette.page, ignoresSafeAreaEdges: [])
    }
  }

  private func archive() async {
    archiving = true
    defer { archiving = false }
    do throws(APIError) {
      try await model.archive()
      archived += 1
      AccessibilityNotification.Announcement("\(model.account?.name ?? "Account") archived").post()
      dismiss()
    } catch {
      self.error = placesShown(error)
    }
  }
}

/// The header's figure, large: a balance (with "estimated" when it still includes estimates), or
/// a place's SMS movement, smaller and signed, never posing as a balance (as Home's rows).
private struct HeaderFigure: View {
  let figure: PlaceFigure

  var body: some View {
    switch figure {
    case .balance(let balances, let estimated):
      VStack(alignment: .leading, spacing: 2) {
        ForEach(balances, id: \.currency) { MoneyText(money: $0).font(.largeTitle.weight(.semibold)) }
        if estimated { Text("Includes estimates").font(.footnote).foregroundStyle(Color.palette.textMuted) }
      }
    case .movement, .nothingTracked:
      // As on Home: a movement is not a balance, so the figure says the balance is unknown and the
      // movement is the fact under it (owner, 9 Dec 2026).
      VStack(alignment: .leading, spacing: 2) {
        Text(PlaceFigure.unknownBalanceLabel).font(.title2.weight(.semibold)).foregroundStyle(Color.palette.textMuted)
        UnknownBalanceNote(figure: figure)
      }
    }
  }
}

/// Editing a place: name, number shown, bank or wallet, counts toward Safe to spend. The form is
/// the preview of what is saved (trust rule 2). Each field has its label beside it, and the name's
/// return key moves on to the number (UX audit, 9 Dec 2026). The bank row names the bank, or says it is
/// loading or couldn't load, never the catalogue's code (UX audit, 9 Dec 2026).
private struct AccountEditSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var form: AccountEditForm
  @State private var list: InstitutionList
  @State private var problem: String?
  @State private var saving = false
  @State private var saved = 0
  @State private var error: APIError?
  @FocusState private var focus: Field?
  let kind: InstitutionKind?
  /// The place's bank as its screen already read it: shown before the list arrives, or if it fails.
  let bankName: String?
  /// Debug preview only (the screen tour): open scrolled to "Counts toward Safe to spend".
  let revealsSpendable: Bool
  let save: (UpdateAccountInput) async throws(APIError) -> AccountSummary

  /// The spending-money switch's row, to scroll to.
  private static let spendableRow = "counts-toward-safe-to-spend"

  /// The sheet's text fields, top to bottom.
  private enum Field: Hashable {
    case name, number
  }

  init(
    account: AccountSummary, kind: InstitutionKind?, api: any NettAPI, bankName: String?, revealsSpendable: Bool = false,
    save: @escaping (UpdateAccountInput) async throws(APIError) -> AccountSummary
  ) {
    _form = State(initialValue: AccountEditForm(account: account))
    _list = State(initialValue: InstitutionList(api: api))
    self.kind = kind
    self.bankName = bankName
    self.revealsSpendable = revealsSpendable
    self.save = save
  }

  var body: some View {
    NavigationStack {
      ScrollViewReader { proxy in
        editForm
          .task {
            guard revealsSpendable, form.canBeSpendable else { return }
            // After the sheet's own animation, so the scroll is not lost to it.
            try? await Task.sleep(for: .milliseconds(600))
            proxy.scrollTo(Self.spendableRow, anchor: .center)
          }
      }
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: problem, title: "Save changes", working: saving) { Task { await submit() } }
      }
      .navigationTitle("Edit account")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .placesErrorAlert($error)
      .sensoryFeedback(.success, trigger: saved)
      .task {
        if kind != nil { await list.load() }
      }
    }
  }

  /// The form itself, inside the sheet's scroll reader.
  private var editForm: some View {
    PaletteForm {
      Section {
        LabeledFieldRow("Name") {
          TextField("Name", text: $form.name, prompt: Text("Account name"))
            .chainedField($focus, .name, order: fields)
        }
      }
      if form.hasNumber {
        Section {
          LabeledFieldRow("Number shown") {
            TextField("Number shown", text: $form.numberMasked, prompt: Text("••0001"))
              .chainedField($focus, .number, order: fields)
          }
        } footer: {
          Text("How the app shows this account, like ••0001. It doesn't change how SMS are matched.")
        }
      }
      if let kind {
        let copy = InstitutionSearch.copy(kind)
        // No section header: the row's own label already says "Bank" (or "Wallet").
        Section {
          NavigationLink {
            InstitutionPicker(
              kind: kind, options: list.options(kind), state: list.state, needsLoad: list.needsLoad, retry: list.load,
              selection: $form.bankCode
            )
            .onAppear { focus = nil }
          } label: {
            LabeledContent(copy.label) {
              Text(InstitutionList.rowValue(code: form.bankCode, name: chosenBankName, state: list.state, kind: kind))
            }
          }
        }
      }
      if form.canBeSpendable {
        Section {
          Toggle("Counts toward Safe to spend", isOn: $form.isSpendable)
            .accessibilityIdentifier("account-counts-toward-safe-to-spend")
            .id(Self.spendableRow)
        } footer: {
          Text("Money here is part of what you can spend day to day.")
        }
      }
    }
  }

  /// The text fields shown for this place: only bank accounts and cards show a number.
  private var fields: [Field] {
    form.hasNumber ? [.name, .number] : [.name]
  }

  /// The chosen bank's name: from the list once it is read, else the one the screen knew, while the
  /// choice is still the place's own.
  private var chosenBankName: String? {
    list.institution(code: form.bankCode)?.name ?? (form.bankCode == form.original.bankCode ? bankName : nil)
  }

  private func submit() async {
    switch form.validate() {
    case .failure(let refused):
      problem = refused.message
    case .success(nil):
      dismiss()
    case .success(let patch?):
      problem = nil
      saving = true
      defer { saving = false }
      do throws(APIError) {
        _ = try await save(patch)
        saved += 1
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

/// Adding how SMS and statements name a place: card ending, account ending, number, or payee. The
/// endings open a number pad, so the keyboard gets Done above it (`keyboardFieldBar`).
private struct AddAliasSheet: View {
  let kinds: [AliasKind]
  let add: (AccountAliasInput) async throws(APIError) -> String
  @Environment(\.dismiss) private var dismiss
  @State private var form: AliasForm
  @State private var problem: String?
  @State private var saving = false
  @State private var added = 0
  @State private var error: APIError?
  @FocusState private var focus: Field?

  /// The sheet's one text field.
  private enum Field: Hashable {
    case value
  }

  init(kinds: [AliasKind], add: @escaping (AccountAliasInput) async throws(APIError) -> String) {
    self.kinds = kinds
    self.add = add
    _form = State(initialValue: AliasForm(kind: kinds.first ?? .payeePattern))
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        if kinds.count > 1 {
          Picker("Kind", selection: $form.kind) {
            ForEach(kinds, id: \.self) { Text(AliasForm.label($0)).tag($0) }
          }
        }
        Section {
          // The label beside the field, not over it as a header (UX audit, 9 Dec 2026).
          LabeledFieldRow(AliasForm.label(form.kind)) {
            TextField(AliasForm.label(form.kind), text: $form.value, prompt: Text(AliasForm.prompt(form.kind)))
              .keyboardType(form.kind == .payeePattern || form.kind == .accountNumber ? .default : .numberPad)
              .textInputAutocapitalization(.characters)
              .autocorrectionDisabled()
              .chainedField($focus, .value, order: [.value])
          }
        } footer: {
          Text(AliasForm.hint(form.kind))
        }
      }
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: problem, title: form.primaryLabel, working: saving) { Task { await submit() } }
      }
      .keyboardFieldBar($focus, order: [.value])
      .navigationTitle("Add alias")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .placesErrorAlert($error)
      .sensoryFeedback(.success, trigger: added)
    }
  }

  private func submit() async {
    switch form.validate() {
    case .failure(let refused):
      problem = refused.message
    case .success(let alias):
      problem = nil
      saving = true
      defer { saving = false }
      do throws(APIError) {
        let message = try await add(alias)
        added += 1
        AccessibilityNotification.Announcement(message).post()
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

extension String {
  /// `card ending 1234` → `Card ending 1234`.
  fileprivate var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

#Preview("Account") {
  NavigationStack { AccountDetailScreen(id: SampleData.Ids.comBank) }.placesPreview()
}

#Preview("Account, SMS only, dark") {
  NavigationStack { AccountDetailScreen(id: SampleData.Ids.sampath) }.placesPreview().preferredColorScheme(.dark)
}

#Preview("Cash, largest text") {
  NavigationStack { AccountDetailScreen(id: SampleData.Ids.cash) }.placesPreview().dynamicTypeSize(.accessibility5)
}

#Preview("Investment") {
  NavigationStack { AccountDetailScreen(id: SampleData.Ids.fixedDeposit) }.placesPreview()
}
