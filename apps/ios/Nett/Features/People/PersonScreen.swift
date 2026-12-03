import NettKit
import SwiftUI

/// One person: what is owed per currency, recent shared transactions, and Settle up ("Record
/// Rs 2,000.00 from Ama"), with Undo for 8 s after (proposed: Undo voids the settlement).
struct PersonScreen: View {
  let id: String
  @Environment(AppServices.self) private var services

  init(id: String) {
    self.id = id
  }

  var body: some View {
    Person(id: id, api: services.api)
  }
}

private struct Person: View {
  @Environment(Router.self) private var router
  @Environment(UndoCenter.self) private var undoCenter
  @State private var model: PersonModel
  @State private var settling: SettleForm?
  /// A recorded settlement whose Undo is offered once its sheet has closed (full 8 s).
  @State private var pendingUndo: (detail: TransactionDetail, message: String)?
  @State private var error: APIError?

  init(id: String, api: any NettAPI) {
    _model = State(initialValue: PersonModel(personId: id, api: api))
  }

  var body: some View {
    List {
      if model.person != nil {
        Section {
          ForEach(model.standings, id: \.self) { standing in
            VStack(alignment: .leading, spacing: 4) {
              Text(standing.text).foregroundStyle(Color.palette.textMuted)
              if standing.settles != nil {
                MoneyText(money: standing.amount).font(.largeTitle.weight(.semibold))
              }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
          }
          if let last = model.person?.lastActivity {
            LabeledContent("Last activity", value: DayText.shortDate(last, today: model.today))
          }
        }
        Section("Recent") {
          if model.recent.isEmpty {
            Text("Nothing shared yet.").foregroundStyle(Color.palette.textMuted)
          }
          ForEach(model.recent) { item in
            PlacesTransactionRow(item: item, today: model.today) { router.open(.transaction(id: item.id)) }
          }
          if model.hasMoreRecent {
            PlacesShowOlderButton(loading: model.isLoadingMore, load: model.loadMoreRecent, error: $error)
          }
          if let person = model.person, !model.recent.isEmpty {
            PlacesRowButton {
              router.open(.timelineFiltered(TimelineScope(.person, id: person.personId, name: person.name)))
            } label: {
              Label("See all", systemImage: "list.bullet.rectangle").foregroundStyle(Color.palette.accent)
            }
          }
        }
      }
    }
    .placesListBackground()
    .overlay {
      if model.person == nil {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading")
        }
      }
    }
    .safeAreaInset(edge: .bottom) {
      if let person = model.person {
        let owes = model.standings.contains { $0.settles != nil }
        Group {
          if owes {
            PlacesPrimaryButton(title: "Settle up with \(person.name)") { settling = model.settleForm() }
          } else {
            Button {
              settling = model.settleForm()
            } label: {
              Text("Record a payment with \(person.name)").frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
          }
        }
        .padding(16)
        .background(.bar)
      }
    }
    .navigationTitle(model.person?.name ?? "Person")
    .navigationBarTitleDisplayMode(.inline)
    .sheet(item: $settling, onDismiss: offerPendingUndo) { form in
      SettleSheet(form: form, model: model) { detail, recorded in
        pendingUndo = (detail, recorded)
      }
    }
    .placesErrorAlert($error)
    .task { await model.load() }
    .refreshable { await model.load() }
  }

  private func offerPendingUndo() {
    guard let (detail, message) = pendingUndo else { return }
    pendingUndo = nil
    let model = self.model
    undoCenter.placesOffer(message) { () async throws(APIError) in
      try await model.undoSettlement(transactionId: detail.id)
    }
  }
}

/// Who paid, how much (keypad), into or out of which place, and when. The button names the
/// outcome: "Record Rs 2,000.00 from Ama".
private struct SettleSheet: View {
  @Environment(\.dismiss) private var dismiss
  @State private var form: SettleForm
  @State private var problem: String?
  @State private var saving = false
  @State private var recorded = 0
  @State private var error: APIError?
  let model: PersonModel
  let done: (TransactionDetail, String) -> Void

  init(form: SettleForm, model: PersonModel, done: @escaping (TransactionDetail, String) -> Void) {
    _form = State(initialValue: form)
    self.model = model
    self.done = done
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Picker("Who paid", selection: $form.direction) {
            Text(SettleForm.directionLabel(.theyPaidMe, name: form.name)).tag(SettleDirection.theyPaidMe)
            Text(SettleForm.directionLabel(.iPaidThem, name: form.name)).tag(SettleDirection.iPaidThem)
          }
          .pickerStyle(.segmented)
          AmountKeypad(input: $form.amount, title: "Amount")
          VStack(spacing: 12) {
            let places = model.places(in: form.currency)
            Picker(form.accountLabel, selection: $form.accountId) {
              Text("Choose").tag(String?.none)
              ForEach(places) { Text($0.name).tag(Optional($0.id)) }
            }
            .pickerStyle(.menu)
            .frame(maxWidth: .infinity, alignment: .leading)
            DatePicker("Date", selection: PlacesDates.binding($form.date), in: ...PlacesDates.date(model.today), displayedComponents: .date)
            TextField("Note (optional)", text: $form.note)
          }
          .padding(16)
          .background(Color.palette.card, in: .rect(cornerRadius: 12))
        }
        .padding(16)
      }
      .background(Color.palette.page)
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: problem, title: form.primaryLabel, working: saving) { Task { await submit() } }
      }
      .navigationTitle("Settle up with \(form.name)")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .placesErrorAlert($error)
      .sensoryFeedback(.success, trigger: recorded)
    }
    .interactiveDismissDisabled(saving)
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
        let detail = try await model.settle(input)
        recorded += 1
        let message = form.recordedMessage(input.amount)
        AccessibilityNotification.Announcement(message).post()
        done(detail, message)
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

#Preview("Person who owes you") {
  NavigationStack { PersonScreen(id: SampleData.Ids.ama) }.placesPreview()
}

#Preview("Person you owe, dark") {
  NavigationStack { PersonScreen(id: SampleData.Ids.kamal) }.placesPreview().preferredColorScheme(.dark)
}

#Preview("All square, largest text") {
  NavigationStack { PersonScreen(id: SampleData.Ids.nimal) }.placesPreview().dynamicTypeSize(.accessibility5)
}
