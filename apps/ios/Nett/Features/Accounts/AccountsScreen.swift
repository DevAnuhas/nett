import NettKit
import SwiftUI

/// Settings → Accounts and Home's rows on the web (`components/settings/accounts-section.tsx`,
/// `components/home/account-groups.tsx`): money places in Everyday and Savings & investments, each
/// with a quiet total, a freshness chip on every balance (D-040), and Add account.
struct AccountsScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    AccountsList(api: services.api)
  }
}

private struct AccountsList: View {
  @Environment(Router.self) private var router
  @State private var model: AccountsModel
  @State private var addingAccount = false

  init(api: any NettAPI) {
    _model = State(initialValue: AccountsModel(api: api))
  }

  var body: some View {
    let today = PlacesFormat.today()
    List {
      Section {
        Text("Bank accounts, cards, cash, wallets and investments. Open one to see how far it is verified.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(model.groups) { group in
        Section {
          ForEach(group.accounts) { account in
            PlacesRowButton {
              router.open(.account(id: account.id))
            } label: {
              PlaceRow(
                account: account, institution: model.institution(for: account), shown: model.shownBalances(account),
                investment: model.investments[account.id], today: today)
            }
            .accessibilityHint("Opens the account")
          }
        } header: {
          GroupHeader(group: group)
        } footer: {
          if let note = group.leftOutNote { Text(note) }
        }
      }
    }
    .placesListBackground()
    .overlay {
      if !model.hasLoaded {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading accounts")
        }
      } else if model.groups.isEmpty {
        ContentUnavailableView(
          "No accounts yet", systemImage: "building.columns",
          description: Text("Add the bank accounts, cards and wallets nett should follow."))
      }
    }
    .navigationTitle("Accounts")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Add account", systemImage: "plus") { addingAccount = true }
      }
    }
    .sheet(isPresented: $addingAccount) {
      AddAccountSheet { _ in Task { await model.load() } }
    }
    .task { await model.load() }
    .refreshable { await model.load() }
  }
}

/// "Everyday" with its total per currency, right-aligned.
private struct GroupHeader: View {
  let group: AccountsModel.Group

  var body: some View {
    HStack(alignment: .firstTextBaseline) {
      Text(group.title)
      Spacer()
      VStack(alignment: .trailing) {
        ForEach(group.totals, id: \.currency) { total in
          MoneyText(money: total).accessibilityLabel("Total \(total.spokenDescription)")
        }
      }
    }
  }
}

/// One place: logo or symbol, name, what it is, its figure, and how fresh the figure is. A place
/// known only from SMS shows its movement, smaller and signed, never as a balance.
struct PlaceRow: View {
  let account: AccountSummary
  let institution: InstitutionView?
  let shown: [Money]
  let investment: PlaceInvestment?
  let today: LocalDate
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let layout = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
    layout {
      PlaceIcon(account: account, institution: institution)
      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .firstTextBaseline) {
          Text(account.name).font(.body)
          Spacer(minLength: 8)
          if !typeSize.isAccessibilitySize { PlaceFigure(account: account, shown: shown, today: today) }
        }
        if typeSize.isAccessibilitySize { PlaceFigure(account: account, shown: shown, today: today) }
        let detail = investment?.label ?? AccountWording.detail(kind: account.kind, numberMasked: account.numberMasked)
        if detail != account.name, !detail.isEmpty {
          Text(institution.map { "\($0.name), \(detail)" } ?? detail)
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
        PlacesChips(chips: PlaceFreshness.chips(for: account, investment: investment, today: today))
      }
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }
}

/// The balance, or the SMS movement when nothing anchors the place (web `PlaceFigure`).
struct PlaceFigure: View {
  let account: AccountSummary
  let shown: [Money]
  let today: LocalDate

  var body: some View {
    if let verification = account.verification, !verification.balanceKnown {
      VStack(alignment: .trailing, spacing: 0) {
        if let since = AccountWording.movementSince(verification, today: today) {
          ForEach(shown, id: \.currency) { MoneyText(money: $0, sign: .always).font(.subheadline) }
          Text(since).font(.caption).foregroundStyle(Color.palette.textMuted)
        } else {
          Text("Nothing tracked yet").font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
      }
      .foregroundStyle(Color.palette.textMuted)
    } else {
      VStack(alignment: .trailing, spacing: 0) {
        ForEach(shown, id: \.currency) { MoneyText(money: $0).font(.body.weight(.semibold)) }
        if AccountWording.balanceIsEstimated(account) {
          Text("estimated").font(.caption).foregroundStyle(Color.palette.textMuted)
        }
      }
    }
  }
}

/// The institution's logo, or a symbol for places without one.
struct PlaceIcon: View {
  let account: AccountSummary
  let institution: InstitutionView?
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 32

  init(account: AccountSummary, institution: InstitutionView?) {
    self.account = account
    self.institution = institution
  }

  var body: some View {
    if let code = account.bankCode {
      InstitutionLogo(code: code, name: institution?.name ?? account.name)
    } else {
      Image(systemName: symbol)
        .font(.body)
        .foregroundStyle(Color.palette.textMuted)
        .frame(width: size, height: size)
        .background(Color.palette.raised, in: .rect(cornerRadius: size * 0.22))
        .accessibilityHidden(true)
    }
  }

  private var symbol: String {
    switch account.kind {
    case .cash: "banknote"
    case .creditCard: "creditcard"
    case .wallet: "wallet.pass"
    case .investment: account.icon ?? "chart.line.uptrend.xyaxis"
    default: "building.columns"
    }
  }
}

#Preview("Accounts") {
  NavigationStack { AccountsScreen() }.placesPreview()
}

#Preview("Accounts, dark") {
  NavigationStack { AccountsScreen() }.placesPreview().preferredColorScheme(.dark)
}

#Preview("Accounts, largest text") {
  NavigationStack { AccountsScreen() }.placesPreview().dynamicTypeSize(.accessibility5)
}
