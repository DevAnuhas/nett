import NettKit
import SwiftUI

/// People (web `/people`): who owes you, whom you owe, everyone square, adding a person, and the
/// shared bills that split with them (edited in Plan).
struct PeopleScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    PeopleList(api: services.api)
  }
}

private struct PeopleList: View {
  @Environment(Router.self) private var router
  @State private var model: PeopleModel
  @State private var adding = false

  init(api: any NettAPI) {
    _model = State(initialValue: PeopleModel(api: api))
  }

  var body: some View {
    let today = PlacesFormat.today()
    let sections = model.sections
    PaletteList {
      Section {
        Text("Who owes you, whom you owe, and settling up either way.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      if model.hasLoaded && model.people.isEmpty {
        // A section of the list, above Shared bills: an overlay drew it over them.
        Section {
          ContentUnavailableView {
            Label("No one yet", systemImage: "person.2")
          } description: {
            Text("Add the people you split bills with or lend to. Nett keeps track of who owes whom, to the cent.")
          } actions: {
            Button("Add a person", systemImage: "person.badge.plus") { adding = true }
              .buttonStyle(.nettSecondary)
          }
        }
        .listRowBackground(Color.clear)
      }
      personSection("Owes you", sections.owesYou, today: today)
      personSection("You owe", sections.youOwe, today: today)
      personSection("All square", sections.allSquare, today: today)
      if model.hasLoaded {
        Section {
          if model.sharedBills.isEmpty {
            Text("No shared bills yet. Add one in Plan and Nett splits it every time it appears.")
              .foregroundStyle(Color.palette.textMuted)
          }
          ForEach(model.sharedBills) { bill in
            VStack(alignment: .leading, spacing: 2) {
              Text(bill.name)
              Text(PeopleModel.sharedBillLine(bill)).font(.subheadline).foregroundStyle(Color.palette.textMuted)
            }
            .accessibilityElement(children: .combine)
          }
          PlacesRowButton {
            router.open(.plan)
          } label: {
            Text("Edit in Plan").foregroundStyle(Color.palette.accent)
          }
        } header: {
          Text("Shared bills")
        }
      }
    }
    .overlay {
      // Only before the first read: nothing else is in the list yet.
      if !model.hasLoaded {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading people")
        }
      }
    }
    .navigationTitle("People")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Add person", systemImage: "person.badge.plus") { adding = true }
      }
    }
    .nettSheet(isPresented: $adding) {
      AddPersonSheet { (input: CreateAccountInput) async throws(APIError) -> AccountSummary in
        try await model.add(input)
      }
    }
    .task { await model.load() }
    .refreshable { await model.load() }
  }

  @ViewBuilder
  private func personSection(_ title: String, _ people: [PersonBalance], today: LocalDate) -> some View {
    if !people.isEmpty {
      Section(title) {
        ForEach(people) { person in
          PlacesRowButton {
            router.open(.person(id: person.personId))
          } label: {
            PersonRow(person: person, today: today)
          }
          .accessibilityHint("Opens \(person.name)")
        }
      }
    }
  }
}

/// A person: name, what is owed in words, the last activity, and the amounts (+ they owe you). The
/// name and its words get the row's width; each amount stays whole (`NameAmountRow`).
private struct PersonRow: View {
  let person: PersonBalance
  let today: LocalDate

  var body: some View {
    let open = person.balances.filter { $0.minor != 0 }
    NameAmountRow {
      Text(person.name)
      Text(subtitle(open)).font(.subheadline).foregroundStyle(Color.palette.textMuted)
    } amount: {
      ForEach(open, id: \.currency) { MoneyText(money: $0, sign: .always, byDirection: true) }
    }
    .accessibilityElement(children: .combine)
  }

  private func subtitle(_ open: [Money]) -> String {
    let standing = PersonStanding(name: person.name, balance: open.first)
    let last = person.lastActivity.map { ". Last activity \(DayText.shortDate($0, today: today))" } ?? ""
    return standing.text + last
  }
}

/// Add someone you share bills with (web `AddPersonSheet`). Their statement name lets repayments
/// settle without asking. Return on the name goes on to the statement name; Done there puts the
/// keyboard away.
private struct AddPersonSheet: View {
  private enum Field: Hashable {
    case name, pattern
  }

  /// The fields in the order Return walks them.
  private static let fields: [Field] = [.name, .pattern]

  let add: (CreateAccountInput) async throws(APIError) -> AccountSummary
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focus: Field?
  @State private var form = AddPersonForm()
  @State private var problem: String?
  @State private var saving = false
  @State private var added = 0
  @State private var error: APIError?

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section("Name") {
          TextField("Name", text: $form.name)
            .textContentType(.name)
            .chainedField($focus, .name, order: Self.fields)
        }
        Section {
          TextField("Bank description contains", text: $form.payeePattern, prompt: Text("K PERERA"))
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .chainedField($focus, .pattern, order: Self.fields)
        } header: {
          Text("Bank description contains")
        } footer: {
          Text("Optional. How their name appears on your statement. Money from them then settles what they owe without asking.")
        }
      }
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: problem, title: form.primaryLabel, working: saving) { Task { await submit() } }
      }
      .navigationTitle("Add a person")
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
    case .success(let input):
      problem = nil
      saving = true
      defer { saving = false }
      do throws(APIError) {
        let person = try await add(input)
        added += 1
        AccessibilityNotification.Announcement("Added \(person.name)").post()
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

#Preview("People") {
  NavigationStack { PeopleScreen() }.placesPreview()
}

#Preview("People, dark") {
  NavigationStack { PeopleScreen() }.placesPreview().preferredColorScheme(.dark)
}

#Preview("People, largest text") {
  NavigationStack { PeopleScreen() }.placesPreview().dynamicTypeSize(.accessibility5)
}
