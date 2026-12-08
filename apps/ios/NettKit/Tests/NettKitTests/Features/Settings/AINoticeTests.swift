import Foundation
import Testing

@testable import NettKit

/// The one-time AI notice (docs/ai.md §8): shown once to someone whose switch is on and whose
/// consent doesn't count, only when this build has the current disclosure, never in the demo;
/// "Not now" remembered per person and per version.
@Suite("Settings: the one-time AI notice")
@MainActor
struct AINoticeTests {
  @Test("a dismissal never records Not now for a different person")
  func ignoresReplacementAccount() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let me = try await profile(api)
    let other = "replacement-account"
    let notice = AINoticeModel(api: api, preferences: preferences)
    notice.open(me)
    try #require(notice.sheet != nil)
    notice.closed(userId: other)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: other)) == nil)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == nil)
    #expect(notice.sheet == nil)
  }

  /// The sample profile: on, never agreed (the server doesn't count it while people need the notice).
  func profile(_ api: MockNettAPI) async throws -> ProfileView { try await api.me() }

  @Test(
    "due only when on, not counted, this build's text current, not the demo and not dismissed for this version",
    arguments: [
      (AIProfileFields.sample(on: true, consent: nil), false, nil, true),
      (.sample(on: false, consent: nil), false, nil, false),
      (.sample(on: true, consent: nil, consented: true), false, nil, false),
      (.sample(on: true, consent: nil, server: "2027-01-01"), false, nil, false),
      (.sample(on: true, consent: nil), true, nil, false),
      (.sample(on: true, consent: nil), false, AIDisclosure.current.version, false),
      (.sample(on: true, consent: nil), false, "2026-01-01-draft", true),
    ] as [(AIProfileFields, Bool, String?, Bool)])
  func isDue(_ fields: AIProfileFields, _ isDemo: Bool, _ dismissed: String?, _ expected: Bool) {
    #expect(AINoticeModel.isDue(fields, isDemo: isDemo, dismissedVersion: dismissed) == expected)
  }

  @Test("no fields from the server yet: never due")
  func noFields() {
    #expect(!AINoticeModel.isDue(nil, isDemo: false, dismissedVersion: nil))
  }

  @Test("Not now: closed, remembered for this version and this person, and not shown again")
  func notNow() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let notice = AINoticeModel(api: api, preferences: preferences)
    let me = try await profile(api)
    notice.check(me, blocked: false)
    let sheet = try #require(notice.sheet)
    #expect(notice.isPresented && sheet.offersAgree)
    sheet.closeDisclosure()
    notice.closed(userId: me.userId)
    #expect(notice.sheet == nil)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == AIDisclosure.current.version)
    notice.check(me, blocked: false)
    #expect(notice.sheet == nil, "never twice for one version")
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "someone-else")) == nil, "per person")
  }

  @Test("Agree: AI runs, nothing is remembered, and the notice isn't due any more")
  func agree() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let notice = AINoticeModel(api: api, preferences: preferences)
    let me = try await profile(api)
    notice.check(me, blocked: false)
    let saved = try #require(await notice.sheet?.agree())
    #expect(saved.aiConsented == true)
    notice.closed(userId: me.userId)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == nil)
    notice.check(saved, blocked: false)
    #expect(notice.sheet == nil)
  }

  @Test("never while something else is up, and never twice at once")
  func blockedAndOnce() async throws {
    let api = MockNettAPI()
    let notice = AINoticeModel(api: api, preferences: .inMemory())
    let me = try await profile(api)
    notice.check(me, blocked: true)
    #expect(notice.sheet == nil)
    notice.check(me, blocked: false)
    let first = try #require(notice.sheet)
    notice.check(me, blocked: false)
    #expect(notice.sheet === first)
  }

  @Test(
    "held back by each of the splash, the lock, a waiting link, the passkey offer and another sheet",
    arguments: [
      (true, false, false, false, false), (false, true, false, false, false), (false, false, true, false, false),
      (false, false, false, true, false), (false, false, false, false, true),
    ] as [(Bool, Bool, Bool, Bool, Bool)])
  func blockedByEach(_ splash: Bool, _ locked: Bool, _ link: Bool, _ passkey: Bool, _ sheet: Bool) {
    #expect(
      AINoticeModel.isBlocked(
        isSplashShowing: splash, isLocked: locked, hasPendingLink: link, isPasskeyOfferShown: passkey,
        isSheetOpen: sheet))
  }

  @Test("with nothing else up, not held back")
  func notBlocked() {
    #expect(
      !AINoticeModel.isBlocked(
        isSplashShowing: false, isLocked: false, hasPendingLink: false, isPasskeyOfferShown: false, isSheetOpen: false))
  }

  @Test("Read and agree opens the disclosure whatever was dismissed, and its Not now is the notice's")
  func openFromSomethingElse() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let me = try await profile(api)
    preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: me.userId))
    let notice = AINoticeModel(api: api, preferences: preferences)
    notice.open(me)
    let sheet = try #require(notice.sheet, "opened by the person, so a dismissal doesn't stop it")
    preferences.remove(PreferenceKeys.aiNoticeDismissed(userId: me.userId))
    sheet.closeDisclosure()
    notice.closed(userId: me.userId)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == AIDisclosure.current.version)
  }

  @Test("Read and agree never opens in the demo, once agreed, or for a disclosure this build doesn't have")
  func openRefuses() async throws {
    let api = MockNettAPI()
    var me = try await profile(api)
    var demo = me
    demo.isDemo = true
    var agreed = me
    agreed.aiConsented = true
    var older = me
    older.aiDisclosureVersion = "2027-01-01"
    for blocked in [demo, agreed, older] {
      let notice = AINoticeModel(api: api, preferences: .inMemory())
      notice.open(blocked)
      #expect(notice.sheet == nil)
    }
    me.aiEnabled = false
    let off = AINoticeModel(api: api, preferences: .inMemory())
    off.open(me)
    #expect(off.sheet != nil, "switched off but not agreed: Agree turns it on, as Settings does")
  }

  @Test("a closed notice with nothing up remembers nothing")
  func closedWithoutSheet() {
    let preferences = Preferences.inMemory()
    AINoticeModel(api: MockNettAPI(), preferences: preferences).closed(userId: "u")
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "u")) == nil)
  }

  @Test("a deleted account's Not now goes with its other choices on this iPhone; another account's stays")
  func forgottenWithTheAccount() {
    let preferences = Preferences.inMemory()
    preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: "user-a"))
    preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: "user-b"))
    PreferenceKeys.removeAll(of: "user-a", from: preferences)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "user-a")) == nil)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "user-b")) == AIDisclosure.current.version)
  }

  @Test("an Agree lost while the server moved to a new disclosure never remembers the new version as dismissed")
  func lostAgreeAcrossANewVersion() async throws {
    let api = ScriptedAPI()
    let preferences = Preferences.inMemory()
    let notice = AINoticeModel(api: api, preferences: preferences)
    let me = try await api.me()
    notice.check(me, blocked: false)
    let sheet = try #require(notice.sheet)
    // The server moves on to a disclosure this build doesn't have, and Agree's answer is lost.
    await api.base.setDisclosure(version: "2027-01-01-draft")
    await api.fail("updateMe", with: APIError.offline)
    #expect(await sheet.agree() != nil, "the profile was read again")
    #expect(!notice.isPresented, "this build can't offer the new version, so the sheet closes")
    notice.closed(userId: me.userId)
    #expect(
      preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) != "2027-01-01-draft",
      "the notice never showed the new version, so it must still come once the app can show it")
  }
}
