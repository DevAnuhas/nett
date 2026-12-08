import NettKit
import SwiftUI

/// Settings → Accounts and Home's rows on the web (`components/settings/accounts-section.tsx`,
/// `components/home/account-groups.tsx`): money places in Everyday and Savings & investments, each
/// with a quiet total, a freshness chip on every balance (D-040), and Add account. Rows are Home's
/// own (`HomeAccountRowView` over `HomeAccounts.groups`), so both screens say the same thing.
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
    List {
      Section {
        Text("Bank accounts, cards, cash, wallets and investments. Open one to see how far it is verified.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(model.groups) { group in
        Section {
          ForEach(group.rows) { row in
            Button {
              router.open(.account(id: row.id))
            } label: {
              HomeAccountRowView(row: row)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the account")
            if row.offersImport {
              Button("Import a statement to see the balance") { router.open(.importFile) }
                .font(.subheadline)
                .tint(Color.palette.accent)
                .frame(minHeight: 44)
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
          }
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
          description: Text("Add the bank accounts, cards and wallets Nett should follow."))
      }
    }
    .navigationTitle("Accounts")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Add account", systemImage: "plus") { addingAccount = true }
      }
    }
    .nettSheet(isPresented: $addingAccount) {
      AddAccountSheet { _ in Task { await model.load() } }
    }
    .task { await model.load() }
    .refreshable { await model.load() }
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
