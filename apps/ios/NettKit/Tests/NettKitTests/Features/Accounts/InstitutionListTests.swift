import Foundation
import Testing

@testable import NettKit

/// UX audit, 9 Dec 2026: the bank picker spun for good after a failed read, and Edit account showed the
/// catalogue's code ("combank") as the bank's name. The list now ends in its reason with Try again,
/// and a row never shows a code.
@Suite("Accounts: the bank and wallet list says when it couldn't load")
@MainActor
struct InstitutionListTests {
  @Test("loading, then loaded; the options are of one kind, in list order")
  func loads() async {
    let list = InstitutionList(api: MockNettAPI())
    #expect(list.state == .loading)
    await list.load()
    #expect(list.state == .loaded)
    #expect(list.loadError == nil && list.hasLoaded && !list.isLoading)
    #expect(list.options(.wallet).map(\.code) == ["genie", "frimi", "paypal"])
    #expect(list.options(.bank).allSatisfy { $0.kind == .bank })
    #expect(list.institution(code: "frimi")?.name == "FriMi")
    #expect(list.institution(code: nil) == nil)
  }

  @Test("a failed read ends in its reason, not a spinner; Try again loads the list")
  func failedThenRetried() async {
    let api = MockNettAPI()
    let list = InstitutionList(api: api)
    await api.failNext(with: .offline)
    await list.load()
    #expect(list.state == .failed(APIError.offline.userMessage))
    #expect(list.institutions.isEmpty && !list.isLoading)
    await list.load()
    #expect(list.state == .loaded)
    #expect(!list.institutions.isEmpty)
  }

  @Test("a later failure keeps a list already read usable")
  func laterFailureKeepsTheList() async {
    let api = MockNettAPI()
    let list = InstitutionList(api: api)
    await list.load()
    let shown = list.institutions
    await api.failNext(with: .offline)
    await list.load()
    #expect(list.loadError == .offline)
    #expect(list.institutions == shown)
    #expect(list.state == .loaded, "the picker keeps listing what it has")
  }

  @Test("a cancelled read says nothing")
  func cancelled() async {
    let list = InstitutionList(api: MockNettAPI(latency: .seconds(30)))
    let task = Task { await list.load() }
    task.cancel()
    await task.value
    #expect(list.loadError == nil && !list.isLoading)
    #expect(list.state == .loading)
  }

  /// Review of #117, 10 Dec 2026: pushing the bank picker cancels the sheet's read, and the picker
  /// spun for good. The list now says it needs a read, the picker starts one, and that read lists.
  @Test("a cancelled read leaves the list needing a read, and the next read lists it")
  func cancelledThenRead() async {
    let api = ScriptedAPI()
    let list = InstitutionList(api: api)
    #expect(list.needsLoad, "before the first read")
    await api.fail("institutions", with: CancellationError())
    await list.load()
    #expect(list.needsLoad, "nothing read, nothing in flight, nothing failed")
    #expect(list.state == .loading && list.loadError == nil && !list.isLoading)
    await list.load()
    #expect(list.state == .loaded && !list.institutions.isEmpty)
    #expect(!list.needsLoad)
  }

  @Test("a failed read shows its reason and asks for no read by itself: Try again does")
  func failedNeedsNoLoad() async {
    let api = MockNettAPI()
    let list = InstitutionList(api: api)
    await api.failNext(with: .offline)
    await list.load()
    #expect(!list.needsLoad, "a picker that read again on its own would loop while offline")
    #expect(list.state == .failed(APIError.offline.userMessage))
  }

  /// The read is held at a gate, not slowed by a sleep: a test that waited for `isLoading` in a
  /// loop could miss it and spin for good, and a sleep could end before the cancel on a busy runner
  /// (10 Dec 2026: both hung hosted `swift test` past its time limit).
  @Test("a read while one is in flight starts no second one, and a cancelled first read needs a read again")
  func oneReadAtATime() async {
    let api = GatedAPI()
    await api.hold(.institutions)
    let list = InstitutionList(api: api)
    let first = Task { await list.load() }
    await api.arrived(.institutions)
    #expect(list.isLoading && !list.needsLoad, "a read is in flight")
    await list.load()
    #expect(list.isLoading, "the second call returned and left the first read running")
    first.cancel()
    // A cancelled request throws, as URLSession's does; the cancelled read sets nothing.
    await api.fail(.institutions, with: .offline)
    await api.release(.institutions)
    await first.value
    #expect(await api.calls.filter { $0 == .institutions }.count == 1)
    #expect(list.needsLoad && list.state == .loading && list.loadError == nil)
  }

  @Test("a row names the bank, or says loading or couldn't load: never the catalogue's code")
  func rowValue() {
    let failed = InstitutionListState.failed("You're offline.")
    for state in [InstitutionListState.loading, .loaded, failed] {
      #expect(InstitutionList.rowValue(code: "combank", name: "Commercial Bank of Ceylon", state: state, kind: .bank)
        == "Commercial Bank of Ceylon")
      #expect(InstitutionList.rowValue(code: nil, name: nil, state: state, kind: .bank) == "Choose a bank")
      #expect(InstitutionList.rowValue(code: "combank", name: nil, state: state, kind: .bank) != "combank")
    }
    #expect(InstitutionList.rowValue(code: "combank", name: nil, state: .loading, kind: .bank) == "Loading…")
    #expect(InstitutionList.rowValue(code: "combank", name: nil, state: failed, kind: .bank) == "Couldn't load the banks")
    #expect(InstitutionList.rowValue(code: "genie", name: nil, state: failed, kind: .wallet) == "Couldn't load the wallets")
    #expect(
      InstitutionList.rowValue(code: "retired", name: nil, state: .loaded, kind: .bank) == "Choose a bank",
      "a code the catalogue no longer lists: choose again")
  }

  @Test("Add account reads through the same list, and its picker state follows it")
  func addAccount() async {
    let api = MockNettAPI()
    let model = AddAccountModel(api: api)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.list.state == .failed(APIError.offline.userMessage))
    #expect(model.loadError == .offline && model.options.isEmpty && model.chosen == nil)
    await model.load()
    #expect(model.list.state == .loaded && model.loadError == nil)
    model.form.bankCode = "combank"
    #expect(model.chosen?.code == "combank")
  }
}

@Suite("Accounts: the account screen offers an import once")
@MainActor
struct AccountImportOfferTests {
  @Test("a bank known only from SMS: the primary is Import statement, so the header has no import link (UX audit, 9 Dec 2026)")
  func smsOnlyBank() async {
    let model = AccountDetailModel(accountId: SampleData.Ids.sampath, api: MockNettAPI(), today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.offersImport)
    #expect(model.canImportStatement)
    #expect(!model.offersHeaderImport)
  }

  @Test("a place whose balance is known offers no header import either")
  func knownBalance() async {
    let model = AccountDetailModel(accountId: SampleData.Ids.comBank, api: MockNettAPI(), today: PlacesFormat.sampleToday)
    await model.load()
    #expect(!model.offersImport && !model.offersHeaderImport)
  }
}

@Suite("Accounts: an alias field has its own placeholder beside its label")
struct AliasPromptTests {
  @Test("every kind has a placeholder, never the label again (UX audit, 9 Dec 2026)")
  func prompts() {
    for kind in [AliasKind.cardLast4, .accountSuffix, .accountNumber, .payeePattern] {
      #expect(!AliasForm.prompt(kind).isEmpty)
      #expect(AliasForm.prompt(kind) != AliasForm.label(kind))
    }
  }
}
