import Foundation
import Testing

@testable import NettKit

/// Owner, 4 Dec 2026 (refining D2): the lock is off for someone new and offered in setup; kept per
/// person; and nobody who used the build before is unlocked by the update (it had the lock on by
/// default with nothing stored). Synthetic people only (`LockPeople`).
@Suite("App lock: per person, and the move from one choice per iPhone")
@MainActor
struct AppLockPerUserTests {
  /// An iPhone's stored preferences: `legacy` is the earlier build's one-iPhone choice (nil: none
  /// stored); `upgraded` says this build has run here already.
  func preferences(legacy: AppLockSettings? = nil, upgraded: Bool = false) -> Preferences {
    let preferences = Preferences.inMemory()
    if let legacy { preferences.set(legacy, for: PreferenceKeys.legacyAppLock) }
    if upgraded { preferences.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration) }
    return preferences
  }

  func lock(_ preferences: Preferences, _ outcomes: [DeviceOwnerOutcome] = [], method: DeviceOwnerMethod = .faceID)
    -> (AppLockModel, FakeAuthenticator)
  {
    let auth = FakeAuthenticator(outcomes, method: method)
    return (AppLockModel(preferences: preferences, authenticator: auth, now: TestClock().now), auth)
  }

  func choice(_ preferences: Preferences, _ user: String) -> AppLockSettings? {
    preferences.value(PreferenceKeys.appLock(userId: user))
  }

  // MARK: Existing people keep their protection

  @Test("someone signed in under the build before, with nothing stored, keeps the lock on: written as their choice")
  func existingDefaultKeepsOn() async {
    let prefs = preferences()
    let (lock, auth) = lock(prefs, [.success])
    #expect(lock.isLocked, "covered from the first frame, before the gate has said")
    await lock.unlock()
    #expect(lock.isLocked && auth.reasons.isEmpty, "never asks before the gate has said who it is")

    lock.userDidChange(to: LockPeople.owner, restored: true)
    #expect(lock.isEnabled)
    #expect(lock.isLocked)
    #expect(choice(prefs, LockPeople.owner) == .earlierDefault, "the old default, now their explicit choice")
    #expect(!lock.takeOffer(isDemo: false), "an existing person is not asked")
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(auth.reasons == ["Unlock Nett"])

    // The next launch (this build has run): still on, from the stored choice.
    let (next, _) = self.lock(prefs)
    #expect(next.isLocked)
    next.userDidChange(to: LockPeople.owner, restored: true)
    #expect(next.isLocked && next.isEnabled)
  }

  @Test("an explicit choice under the build before is kept as it was: off stays off, on stays on with its delay")
  func existingExplicitKept() {
    for legacy in [AppLockSettings(isEnabled: false, delay: .fifteenMinutes), AppLockSettings(isEnabled: true, delay: .immediately)] {
      let prefs = preferences(legacy: legacy)
      let (lock, _) = lock(prefs)
      #expect(lock.isLocked == legacy.isEnabled, "launch follows the earlier choice")
      lock.userDidChange(to: LockPeople.owner, restored: true)
      #expect(lock.settings == legacy)
      #expect(lock.isLocked == legacy.isEnabled)
      #expect(choice(prefs, LockPeople.owner) == legacy)
      #expect(prefs.value(PreferenceKeys.legacyAppLock) == nil, "the one-iPhone choice is gone once moved")
    }
  }

  @Test("signed out when the update came: the next person to sign in is the earlier choice's owner, then no one")
  func signedOutAtUpdate() {
    let prefs = preferences(legacy: AppLockSettings(isEnabled: true, delay: .fifteenMinutes))
    let (lock, _) = lock(prefs)
    lock.userDidChange(to: nil, restored: true)
    #expect(!lock.isLocked, "signed out: nothing to protect")
    lock.userDidChange(to: LockPeople.owner, restored: false)
    #expect(lock.settings == AppLockSettings(isEnabled: true, delay: .fifteenMinutes))
    #expect(!lock.isLocked, "they have just signed in; the lock applies from the next return")
    #expect(!lock.takeOffer(isDemo: false))

    lock.userDidChange(to: nil, restored: false)
    lock.userDidChange(to: LockPeople.other, restored: false)
    #expect(lock.settings == .newUser, "someone else never inherits it")
    #expect(choice(prefs, LockPeople.other) == nil)
  }

  @Test("a fresh install: covered for a moment, never asked, then off for whoever signs in first")
  func freshInstall() async {
    let prefs = preferences()
    let (lock, auth) = lock(prefs, [.success])
    lock.userDidChange(to: nil, restored: true)
    #expect(!lock.isLocked)
    #expect(prefs.value(PreferenceKeys.appLockMigration) == AppLockMigration(unclaimed: nil))
    lock.userDidChange(to: LockPeople.owner, restored: false)
    #expect(lock.settings == .newUser)
    #expect(!lock.isEnabled && !lock.isLocked)
    #expect(choice(prefs, LockPeople.owner) == nil, "the default is not written as a choice")
    #expect(lock.takeOffer(isDemo: false), "setup offers it")
    #expect(auth.reasons.isEmpty)
  }

  @Test("the move is made once: a later launch with nothing stored treats the next person as new")
  func migrationOnce() {
    let prefs = preferences(upgraded: true)
    let (lock, _) = lock(prefs)
    #expect(!lock.isLocked, "nobody was signed in when Nett last ran")
    lock.userDidChange(to: LockPeople.other, restored: false)
    #expect(lock.settings == .newUser)
  }

  // MARK: Per person

  @Test("each person's choice is their own: one's on never covers another, and comes back with them")
  func perPerson() async {
    let prefs = preferences(upgraded: true)
    let (lock, _) = lock(prefs, [.success])
    lock.userDidChange(to: LockPeople.owner, restored: false)
    await lock.setEnabled(true)
    #expect(choice(prefs, LockPeople.owner)?.isEnabled == true)

    lock.userDidChange(to: nil, restored: false)
    lock.userDidChange(to: LockPeople.other, restored: false)
    #expect(!lock.isEnabled, "the other person is new here")
    #expect(lock.takeOffer(isDemo: false))

    lock.userDidChange(to: nil, restored: false)
    lock.userDidChange(to: LockPeople.owner, restored: false)
    #expect(lock.isEnabled)
    #expect(!lock.takeOffer(isDemo: false), "an ordinary sign-in never asks again")

    // Nett opens next time with the owner: covered from the first frame, by their choice.
    let (next, _) = self.lock(prefs)
    #expect(next.isLocked)
  }

  @Test("the Settings switch and delay change the signed-in person's choice only")
  func settingsPerPerson() async {
    let prefs = preferences(upgraded: true)
    let (lock, auth) = lock(prefs, [.success])
    lock.userDidChange(to: LockPeople.other, restored: false)
    await lock.setEnabled(true)
    lock.setDelay(.immediately)
    #expect(choice(prefs, LockPeople.other) == AppLockSettings(isEnabled: true, delay: .immediately))
    #expect(choice(prefs, LockPeople.owner) == nil)
    #expect(auth.reasons == ["Turn on the lock for Nett"])
  }

  @Test("signed out, the switch changes nothing")
  func signedOutSwitch() async {
    let (lock, auth) = lock(preferences(upgraded: true), [.success])
    lock.userDidChange(to: nil, restored: true)
    await lock.setEnabled(true)
    lock.setDelay(.immediately)
    #expect(!lock.settings.isEnabled)
    #expect(auth.reasons.isEmpty)
  }
}

/// Setup's "Lock Nett with Face ID?" (owner, 4 Dec 2026).
@Suite("App lock: setup's offer")
@MainActor
struct AppLockOfferTests {
  /// Someone new, just signed in on an upgraded iPhone.
  func newPerson(_ outcomes: [DeviceOwnerOutcome] = [], method: DeviceOwnerMethod = .faceID)
    -> (AppLockModel, FakeAuthenticator, Preferences)
  {
    let prefs = Preferences.inMemory()
    prefs.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration)
    let auth = FakeAuthenticator(outcomes, method: method)
    let lock = AppLockModel(preferences: prefs, authenticator: auth, now: TestClock().now)
    lock.userDidChange(to: LockPeople.other, restored: false)
    return (lock, auth, prefs)
  }

  func choice(_ prefs: Preferences) -> AppLockSettings? { prefs.value(PreferenceKeys.appLock(userId: LockPeople.other)) }

  @Test("reaching the question asks nothing; Enable asks Face ID once and, on success, the lock is on")
  func optIn() async {
    let (lock, auth, prefs) = newPerson([.success])
    #expect(lock.takeOffer(isDemo: false))
    #expect(auth.reasons.isEmpty, "no Face ID just for reaching the step")
    #expect(await lock.acceptOffer() == .success)
    #expect(auth.reasons == ["Lock Nett with Face ID"])
    #expect(choice(prefs) == AppLockSettings(isEnabled: true, delay: .oneMinute))
    #expect(lock.isEnabled)
    #expect(!lock.isLocked, "turning it on does not lock the open app")
    #expect(!lock.takeOffer(isDemo: false), "never asked again")
  }

  @Test("Not now: off, stored as the choice, never asked again, and Face ID is never asked")
  func notNow() {
    let (lock, auth, prefs) = newPerson()
    #expect(lock.takeOffer(isDemo: false))
    lock.declineOffer()
    #expect(choice(prefs) == AppLockSettings(isEnabled: false, delay: .oneMinute))
    #expect(!lock.isEnabled)
    #expect(!lock.takeOffer(isDemo: false))
    #expect(auth.reasons.isEmpty)
  }

  @Test(
    "cancelled, failed or unavailable: the lock stays off, nothing is stored, and it is not asked again",
    arguments: [DeviceOwnerOutcome.cancelled, .failed, .unavailable])
  func optInFails(_ outcome: DeviceOwnerOutcome) async {
    let (lock, _, prefs) = newPerson([outcome])
    #expect(await lock.acceptOffer() == outcome)
    #expect(!lock.isEnabled)
    #expect(choice(prefs) == nil)
    #expect(!lock.takeOffer(isDemo: false))
  }

  @Test("no Face ID set up (passcode only, or no passcode): not offered, now or later; Enable asks nothing")
  func notEnrolled() async {
    for method in [DeviceOwnerMethod.passcode, .unavailable] {
      let (lock, auth, _) = newPerson([.success], method: method)
      #expect(!lock.takeOffer(isDemo: false))
      auth.setMethod(.faceID)
      #expect(!lock.takeOffer(isDemo: false), "enrolling later does not bring the question back")
      let (direct, directAuth, prefs) = newPerson([.success], method: method)
      #expect(await direct.acceptOffer() == .unavailable)
      #expect(directAuth.reasons.isEmpty)
      #expect(!direct.isEnabled)
      #expect(prefs.value(PreferenceKeys.appLock(userId: LockPeople.other)) == nil)
    }
  }

  @Test("never in the demo, never for someone with a choice, never signed out")
  func notOffered() {
    let (demo, _, _) = newPerson()
    #expect(!demo.takeOffer(isDemo: true))
    #expect(demo.takeOffer(isDemo: false), "the demo check does not count as asking")

    let (chosen, _, prefs) = newPerson()
    prefs.set(AppLockSettings(isEnabled: false), for: PreferenceKeys.appLock(userId: LockPeople.other))
    #expect(!chosen.takeOffer(isDemo: false))

    let (out, _, _) = newPerson()
    out.userDidChange(to: nil, restored: false)
    #expect(!out.takeOffer(isDemo: false))
  }

  @Test("the question's words name this iPhone's method")
  func wording() {
    #expect(AppLockOfferText.title(.faceID) == "Lock Nett with Face ID?")
    #expect(AppLockOfferText.title(.touchID) == "Lock Nett with Touch ID?")
    #expect(AppLockOfferText.enable(.faceID) == "Enable Face ID")
    #expect(AppLockOfferText.notNow == "Not now")
    #expect(AppLockOfferText.symbol(.faceID) == "faceid")
    #expect(AppLockOfferText.symbol(.touchID) == "touchid")
    #expect(AppLockOfferText.footnote == "You can change this any time in Settings.")
  }
}
