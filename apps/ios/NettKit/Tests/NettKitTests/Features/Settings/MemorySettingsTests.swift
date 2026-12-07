import Foundation
import Testing

@testable import NettKit

/// Settings › What Nett remembers (docs/ai.md §7): the facts newest first, each with where it came
/// from and the split it fills in; edit the words, stop a split filling in, forget a fact.
@Suite("Settings: what Nett remembers")
@MainActor
struct MemorySettingsTests {
  /// The mock holding the sample facts (newest first): Kottu Corner with a split, the water bill
  /// without.
  func seeded() async -> MockNettAPI {
    let api = MockNettAPI()
    await api.seedMemory(SampleData.memoryFacts)
    return api
  }

  func withSplit() throws -> MemoryFact { try #require(SampleData.memoryFacts.first { $0.split != nil }) }
  func contextOnly() throws -> MemoryFact { try #require(SampleData.memoryFacts.first { $0.split == nil }) }

  // MARK: The list

  @Test("lists the facts newest first; nothing yet is an empty list, loaded")
  func list() async throws {
    let model = MemorySettingsModel(api: await seeded())
    await model.load()
    #expect(model.hasLoaded && model.facts.map(\.id) == SampleData.memoryFacts.map(\.id))
    let empty = MemorySettingsModel(api: MockNettAPI())
    await empty.load()
    #expect(empty.hasLoaded && empty.facts.isEmpty && empty.loadError == nil)
  }

  @Test("a failed load says why; loading again recovers")
  func failedLoad() async throws {
    let api = await seeded()
    let model = MemorySettingsModel(api: api)
    await api.failNext(with: .offline)
    await model.load()
    #expect(!model.hasLoaded && model.loadError == APIError.offline.userMessage)
    await model.load()
    #expect(model.hasLoaded && model.loadError == nil && model.facts.count == 2)
  }

  @Test("where it came from and the split it fills in, in words")
  func lines() throws {
    let today = try #require(LocalDate("2026-12-05"))
    #expect(MemorySettingsModel.sourceLine(try withSplit(), today: today) == "From a payment on 28 Nov")
    var lastYear = try withSplit()
    lastYear.source.date = "2025-11-28"
    #expect(MemorySettingsModel.sourceLine(lastYear, today: today) == "From a payment on 28 Nov 2025")
    #expect(MemorySettingsModel.splitLine(try withSplit()) == "Fills in Eating out: you 1, Ama 1")
    #expect(MemorySettingsModel.splitLine(try contextOnly()) == nil)
    var weighted = try withSplit()
    weighted.split?.myWeight = 2
    weighted.split?.shares.append(RememberedSplit.Share(personId: SampleData.Ids.kamal, name: "Kamal", weight: 3))
    #expect(MemorySettingsModel.splitLine(weighted) == "Fills in Eating out: you 2, Ama 1, Kamal 3")
  }

  @Test("the off note shows whenever AI isn't running, and never before the app API sends the switch")
  func offNote() {
    let agreed = AIConsent(version: AIDisclosure.current.version, at: "2026-12-01T10:00:00.000Z")
    #expect(!MemorySettingsModel.showsOffNote(AIProfileFields.sample(on: true, consent: agreed), isDemo: false))
    #expect(MemorySettingsModel.showsOffNote(AIProfileFields.sample(on: false, consent: agreed), isDemo: false))
    #expect(MemorySettingsModel.showsOffNote(AIProfileFields.sample(on: true, consent: nil), isDemo: false))
    #expect(MemorySettingsModel.showsOffNote(AIProfileFields.sample(on: true, consent: agreed), isDemo: true))
    #expect(!MemorySettingsModel.showsOffNote(nil, isDemo: false))
  }

  // MARK: Forget

  @Test("Forget after the confirmation: gone from the list and the server; already gone counts")
  func forget() async throws {
    let api = await seeded()
    let model = MemorySettingsModel(api: api)
    await model.load()
    let first = try #require(model.facts.first)
    #expect(await model.delete(first))
    #expect(!model.facts.contains { $0.id == first.id } && model.writes == 1)
    #expect(try await api.memory().map(\.id) == [try contextOnly().id])
    let last = try #require(model.facts.first)
    await api.failNext(with: .notFound("That isn’t remembered any more."))
    #expect(await model.delete(last), "forgotten elsewhere: the same outcome")
    #expect(model.facts.isEmpty && model.actionError == nil)
  }

  @Test("a failed Forget keeps the fact and says why")
  func failedForget() async throws {
    let api = await seeded()
    let model = MemorySettingsModel(api: api)
    await model.load()
    let fact = try #require(model.facts.first)
    await api.failNext(with: .offline)
    #expect(!(await model.delete(fact)))
    #expect(model.facts.contains(fact) && model.actionError == APIError.offline.userMessage && model.writes == 0)
    #expect(model.deleting.isEmpty)
  }

  @Test("after Forget, VoiceOver focus moves to the next fact, else to the section heading")
  func focusAfterForget() async throws {
    let model = MemorySettingsModel(api: await seeded())
    await model.load()
    let ids = model.facts.map(\.id)
    let first = try #require(model.facts.first)
    #expect(await model.delete(first))
    #expect(model.focusAfterDelete == FocusRequest(.item(ids[1]), serial: 1))
    let last = try #require(model.facts.first)
    #expect(await model.delete(last))
    #expect(model.focusAfterDelete == FocusRequest(.heading, serial: 2))
  }

  @Test("one Forget at a time per fact: a second tap while it runs does nothing")
  func forgetOnce() async throws {
    let api = GatedAPI()
    await api.mock.seedMemory(SampleData.memoryFacts)
    let model = MemorySettingsModel(api: api)
    await model.load()
    let fact = try #require(model.facts.first)
    await api.hold(.deleteMemoryFact)
    let forgetting = Task { await model.delete(fact) }
    await api.arrived(.deleteMemoryFact)
    #expect(model.deleting == [fact.id])
    #expect(!(await model.delete(fact)))
    await api.release(.deleteMemoryFact)
    #expect(await forgetting.value)
    #expect(model.deleting.isEmpty && model.writes == 1)
  }

  @Test("an edit saved in the editor takes the fact's place; a fact forgotten meanwhile isn't brought back")
  func replace() async throws {
    let model = MemorySettingsModel(api: await seeded())
    await model.load()
    var edited = try withSplit()
    edited.fact = "Kottu Corner is split with Ama."
    model.replace(edited)
    #expect(model.facts.first == edited && model.writes == 1)
    #expect(await model.delete(edited))
    model.replace(edited)
    #expect(!model.facts.contains { $0.id == edited.id } && model.writes == 2)
  }

  @Test("a list read overtaken by Forget never brings the fact back")
  func staleReadAfterForget() async throws {
    let api = GatedAPI()
    await api.mock.seedMemory(SampleData.memoryFacts)
    let model = MemorySettingsModel(api: api)
    await model.load()
    let fact = try #require(model.facts.first)
    await api.hold(.memory)
    let refreshing = Task { await model.load() }
    await api.arrived(.memory)
    #expect(await model.delete(fact))
    await api.release(.memory)
    await refreshing.value
    #expect(!model.facts.contains { $0.id == fact.id }, "the read started before Forget finished")
  }

  @Test("a list read overtaken by an edit never puts the old words back")
  func staleReadAfterEdit() async throws {
    let api = GatedAPI()
    await api.mock.seedMemory(SampleData.memoryFacts)
    let model = MemorySettingsModel(api: api)
    await model.load()
    var edited = try #require(model.facts.first)
    edited.fact = "New words"
    await api.hold(.memory)
    let refreshing = Task { await model.load() }
    await api.arrived(.memory)
    model.replace(edited)
    await api.release(.memory)
    await refreshing.value
    #expect(model.facts.first?.fact == "New words")
  }

  @Test("a read with nothing changed meanwhile lands")
  func readLands() async throws {
    let api = GatedAPI()
    await api.mock.seedMemory(SampleData.memoryFacts)
    let model = MemorySettingsModel(api: api)
    await model.load()
    await api.mock.seedMemory([try contextOnly()])
    await model.load()
    #expect(model.facts.map(\.id) == [try contextOnly().id])
  }

  @Test("the editor found it forgotten elsewhere: it leaves the list with the server's words, focus moves on")
  func removeGone() async throws {
    let model = MemorySettingsModel(api: await seeded())
    await model.load()
    let ids = model.facts.map(\.id)
    let first = try #require(model.facts.first)
    model.removeGone(id: first.id, message: "That isn’t remembered any more.")
    #expect(!model.facts.contains { $0.id == first.id } && model.actionError == "That isn’t remembered any more.")
    #expect(model.focusAfterDelete == FocusRequest(.after(removing: first.id, from: ids), serial: 1))
    model.removeGone(id: "not-here", message: nil)
    #expect(model.facts.count == 1 && model.actionError == nil)
  }

  // MARK: Edit

  @Test("Save sends the new words, trimmed; unchanged, empty or over 280 characters can't be saved")
  func saveWords() async throws {
    let api = await seeded()
    let original = try withSplit()
    let model = MemoryEditModel(api: api, fact: original)
    #expect(!model.canSave, "nothing changed")
    model.text = "   "
    #expect(!model.canSave && !model.isTooLong)
    model.text = String(repeating: "a", count: 281)
    #expect(!model.canSave && model.isTooLong)
    model.text = String(repeating: "🟢", count: 141)
    #expect(!model.canSave && model.isTooLong)
    model.text = String(repeating: "🟢", count: 140)
    #expect(model.canSave && !model.isTooLong)
    model.text = String(repeating: "a", count: 280)
    #expect(model.canSave && !model.isTooLong)
    model.text = "  Kottu Corner is split with Ama.  "
    let saved = try #require(await model.save())
    #expect(saved.fact == "Kottu Corner is split with Ama." && model.text == saved.fact)
    #expect(saved.split == original.split, "the split stays")
    #expect(saved.originalWords == original.originalWords, "what they wrote is never edited")
    #expect(try await api.memory().first?.fact == saved.fact)
    #expect(!model.canSave, "saved: nothing left to save")
  }

  @Test("Stop filling in this split: the fact stays as context only; words being edited stay")
  func clearSplit() async throws {
    let api = await seeded()
    let original = try withSplit()
    let model = MemoryEditModel(api: api, fact: original)
    #expect(model.canClearSplit)
    model.text = "Still editing these words"
    let saved = try #require(await model.clearSplit())
    #expect(saved.split == nil && saved.fact == original.fact)
    #expect(model.fact.split == nil && !model.canClearSplit)
    #expect(model.text == "Still editing these words" && model.canSave)
    #expect(try await api.memory().first?.split == nil)
    let contextOnly = MemoryEditModel(api: api, fact: try contextOnly())
    #expect(!contextOnly.canClearSplit)
    #expect(await contextOnly.clearSplit() == nil)
  }

  @Test("Stop filling in with no words edited: the field shows what was saved")
  func clearSplitUnedited() async throws {
    let model = MemoryEditModel(api: await seeded(), fact: try withSplit())
    _ = try #require(await model.clearSplit())
    #expect(model.text == model.fact.fact && !model.canSave)
  }

  @Test("a failed edit says why and changes nothing; a fact forgotten elsewhere says so")
  func failedEdit() async throws {
    let api = await seeded()
    let original = try withSplit()
    let model = MemoryEditModel(api: api, fact: original)
    model.text = "New words"
    await api.failNext(with: .offline)
    #expect(await model.save() == nil)
    #expect(model.problem == APIError.offline.userMessage && model.fact == original && model.text == "New words")
    try await api.deleteMemoryFact(id: original.id)
    #expect(await model.clearSplit() == nil)
    #expect(model.problem == "That isn’t remembered any more.")
  }

  @Test("forgotten elsewhere: the editor is gone, nothing more can be sent")
  func goneElsewhere() async throws {
    let api = await seeded()
    let original = try withSplit()
    let model = MemoryEditModel(api: api, fact: original)
    model.text = "New words"
    try await api.deleteMemoryFact(id: original.id)
    #expect(await model.save() == nil)
    #expect(model.isGone && model.problem == "That isn’t remembered any more.")
    #expect(!model.canSave && !model.canClearSplit)
    #expect(await model.clearSplit() == nil)
  }

  @Test("forgotten elsewhere says so in the app's words, whatever the server's message")
  func goneInOwnWords() async throws {
    let api = ScriptedAPI()
    await api.base.seedMemory(SampleData.memoryFacts)
    let model = MemoryEditModel(api: api, fact: try withSplit())
    model.text = "New words"
    await api.fail("updateMemoryFact", with: APIError.notFound("fact not found"))
    #expect(await model.save() == nil)
    #expect(model.isGone && model.problem == MemoryEditModel.goneMessage)
  }

  @Test("any other failure leaves the editor open to try again")
  func notGoneOnOtherFailures() async throws {
    let api = await seeded()
    let model = MemoryEditModel(api: api, fact: try withSplit())
    model.text = "New words"
    await api.failNext(with: .offline)
    #expect(await model.save() == nil)
    #expect(!model.isGone && model.canSave)
  }

  @Test("while a change saves, nothing else can be sent")
  func busy() async throws {
    let api = GatedAPI()
    await api.mock.seedMemory(SampleData.memoryFacts)
    let model = MemoryEditModel(api: api, fact: try withSplit())
    model.text = "New words"
    await api.hold(.updateMemoryFact)
    let saving = Task { await model.save() }
    await api.arrived(.updateMemoryFact)
    #expect(model.isSaving && model.isBusy && !model.canSave && !model.canClearSplit)
    #expect(await model.clearSplit() == nil)
    await api.release(.updateMemoryFact)
    #expect(await saving.value?.fact == "New words")
    #expect(!model.isBusy)
  }
}
