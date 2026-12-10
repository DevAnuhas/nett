import NettKit
import SwiftUI

/// Settings → Accounts and Home's rows on the web (`components/settings/accounts-section.tsx`,
/// `components/home/account-groups.tsx`): money places in Everyday and Savings & investments, each
/// with a quiet total, a freshness chip on every balance (D-040), and Add account. Groups, rows and
/// totals are Home's own (`HomeAccountGroupSection` over `HomeAccounts.groups`), so both screens say
/// the same thing.
struct AccountsScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    AccountsList(api: services.api)
  }
}

private struct AccountsList: View {
  @State private var model: AccountsModel
  @State private var addingAccount = false

  init(api: any NettAPI) {
    _model = State(initialValue: AccountsModel(api: api))
  }

  var body: some View {
    PaletteList {
      Section {
        Text("Bank accounts, cards, cash, wallets and investments. Open one to see how far it is verified.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(model.groups) { group in
        HomeAccountGroupSection(group: group)
      }
    }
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
