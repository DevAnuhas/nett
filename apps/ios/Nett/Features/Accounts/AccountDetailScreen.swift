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
    .nettSheet(item: $sheet) { sheet in
      switch sheet {
      case .edit:
        if let account = model.account {
          AccountEditSheet(account: account, kind: AccountEditForm(account: account).institutionKind) {
            (patch: UpdateAccountInput) async throws(APIError) -> AccountSummary in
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
          PlacesFlowLayout {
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
      if model.offersImport {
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
      Button(role: .destructive) {
        confirmingArchive = true
      } label: {
        HStack {
          Text(model.archiveButton)
          if archiving { ProgressView() }
        }
      }
      .actionTone(.destructive)
      .disabled(archiving)
      .frame(minHeight: 44)
    } footer: {
      Text("Archive an account you closed. Its history stays.")
    }
  }

  /// The screen's one primary action: Import statement for bank places, Count cash for cash.
  @ViewBuilder private var primaryAction: some View {
    if model.canImportStatement {
      PrimaryButton("Import statement") {
        router.open(model.account.map { .importFileFor(accountId: $0.id) } ?? .importFile)
      }
        .padding(16)
        .background(Color.palette.page)
    } else if model.isCashPlace {
      PrimaryButton("Count cash") { sheet = .cashCount }
        .padding(16)
        .background(Color.palette.page)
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
/// the preview of what is saved (trust rule 2).
private struct AccountEditSheet: View {
  @Environment(AppServices.self) private var services
  @Environment(\.dismiss) private var dismiss
  @State private var form: AccountEditForm
  @State private var institutions: [InstitutionView] = []
  @State private var problem: String?
  @State private var saving = false
  @State private var saved = 0
  @State private var error: APIError?
  let kind: InstitutionKind?
  let save: (UpdateAccountInput) async throws(APIError) -> AccountSummary

  init(
    account: AccountSummary, kind: InstitutionKind?,
    save: @escaping (UpdateAccountInput) async throws(APIError) -> AccountSummary
  ) {
    _form = State(initialValue: AccountEditForm(account: account))
    self.kind = kind
    self.save = save
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section("Name") {
          TextField("Account name", text: $form.name)
        }
        if form.hasNumber {
          Section {
            TextField("Number shown", text: $form.numberMasked)
          } header: {
            Text("Number shown")
          } footer: {
            Text("How the app shows this account, like ••0001. It doesn't change how SMS are matched.")
          }
        }
        if let kind {
          Section(InstitutionSearch.copy(kind).label) {
            NavigationLink {
              InstitutionPicker(kind: kind, options: institutions.filter { $0.kind == kind }, selection: $form.bankCode)
            } label: {
              LabeledContent(InstitutionSearch.copy(kind).label) {
                Text(institutions.first { $0.code == form.bankCode }?.name ?? form.bankCode ?? InstitutionSearch.copy(kind).choose)
              }
            }
          }
        }
        if form.canBeSpendable {
          Section {
            Toggle("Counts toward Safe to spend", isOn: $form.isSpendable)
          } footer: {
            Text("Money here is part of what you can spend day to day.")
          }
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
        if kind != nil { institutions = (try? await services.api.institutions()) ?? [] }
      }
    }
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
          TextField(AliasForm.label(form.kind), text: $form.value)
            .keyboardType(form.kind == .payeePattern || form.kind == .accountNumber ? .default : .numberPad)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .focused($focus, equals: .value)
        } header: {
          Text(AliasForm.label(form.kind))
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
