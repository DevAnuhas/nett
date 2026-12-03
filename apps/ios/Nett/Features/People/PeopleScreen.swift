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
    List {
      Section {
        Text("Who owes you, whom you owe, and settling up either way.")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      }
      personSection("Owes you", sections.owesYou, today: today)
      personSection("You owe", sections.youOwe, today: today)
      personSection("All square", sections.allSquare, today: today)
      if model.hasLoaded {
        Section {
          if model.sharedBills.isEmpty {
            Text("No shared bills yet. Add one in Plan and nett splits it every time it appears.")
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
    .placesListBackground()
    .overlay {
      if !model.hasLoaded {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading people")
        }
      } else if model.people.isEmpty {
        ContentUnavailableView(
          "No one yet", systemImage: "person.2",
          description: Text("Add the people you split bills with or lend to. nett keeps track of who owes whom, to the cent."))
      }
    }
    .navigationTitle("People")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Add person", systemImage: "person.badge.plus") { adding = true }
      }
    }
    .sheet(isPresented: $adding) {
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

/// A person: name, what is owed in words, the last activity, and the amounts (+ they owe you).
private struct PersonRow: View {
  let person: PersonBalance
  let today: LocalDate

  var body: some View {
    let open = person.balances.filter { $0.minor != 0 }
    HStack(alignment: .firstTextBaseline) {
      VStack(alignment: .leading, spacing: 2) {
        Text(person.name)
        Text(subtitle(open)).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
      Spacer(minLength: 8)
      VStack(alignment: .trailing) {
        ForEach(open, id: \.currency) { MoneyText(money: $0, sign: .always, byDirection: true) }
      }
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
/// settle without asking.
private struct AddPersonSheet: View {
  let add: (CreateAccountInput) async throws(APIError) -> AccountSummary
  @Environment(\.dismiss) private var dismiss
  @State private var form = AddPersonForm()
  @State private var problem: String?
  @State private var saving = false
  @State private var added = 0
  @State private var error: APIError?

  var body: some View {
    NavigationStack {
      Form {
        Section("Name") {
          TextField("Name", text: $form.name)
            .textContentType(.name)
        }
        Section {
          TextField("Bank description contains", text: $form.payeePattern, prompt: Text("K PERERA"))
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
        } header: {
          Text("Bank description contains")
        } footer: {
          Text("Optional. How their name appears on your statement. Money from them then settles what they owe without asking.")
        }
      }
      .placesListBackground()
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
    .presentationDetents([.medium, .large])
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
