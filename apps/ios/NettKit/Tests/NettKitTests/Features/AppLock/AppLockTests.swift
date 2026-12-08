import Foundation
import Synchronization
import Testing

@testable import NettKit

/// A scripted Face ID: answers each ask with the next outcome and records the reasons. The method
/// can change mid-test (a passcode set or removed in the iPhone's Settings).
final class FakeAuthenticator: DeviceOwnerAuthenticating {
  private let state: Mutex<(outcomes: [DeviceOwnerOutcome], reasons: [String])>
  private let available: Mutex<DeviceOwnerMethod>

  init(_ outcomes: [DeviceOwnerOutcome] = [], method: DeviceOwnerMethod = .faceID) {
    state = Mutex((outcomes, []))
    available = Mutex(method)
  }

  func method() -> DeviceOwnerMethod { available.withLock { $0 } }

  func setMethod(_ method: DeviceOwnerMethod) { available.withLock { $0 = method } }

  func authenticate(reason: String) async -> DeviceOwnerOutcome {
    state.withLock { state in
      state.reasons.append(reason)
      return state.outcomes.isEmpty ? .failed : state.outcomes.removeFirst()
    }
  }

  var reasons: [String] { state.withLock { $0.reasons } }
}

@Suite("App lock: when it asks")
struct AppLockPolicyTests {
  let start = Date(timeIntervalSince1970: 1_796_000_000)

  @Test("off never asks, at launch or on return")
  func off() {
    let settings = AppLockSettings(isEnabled: false, delay: .immediately)
    #expect(!AppLockPolicy.requiresUnlock(settings: settings, backgroundedAt: nil, now: start))
    #expect(!AppLockPolicy.requiresUnlock(settings: settings, backgroundedAt: start, now: start + 3600))
  }

  @Test("on always asks at launch")
  func launch() {
    for delay in AppLockDelay.allCases {
      #expect(AppLockPolicy.requiresUnlock(settings: AppLockSettings(isEnabled: true, delay: delay), backgroundedAt: nil, now: start))
    }
  }

  @Test(
    "on return it asks once the app was away for the delay or longer",
    arguments: [
      (AppLockDelay.immediately, 0.0, true), (.immediately, 0.5, true),
      (.oneMinute, 59.9, false), (.oneMinute, 60, true), (.oneMinute, 3600, true),
      (.fifteenMinutes, 899, false), (.fifteenMinutes, 900, true),
    ])
  func delays(delay: AppLockDelay, away: Double, asks: Bool) {
    let settings = AppLockSettings(isEnabled: true, delay: delay)
    #expect(AppLockPolicy.requiresUnlock(settings: settings, backgroundedAt: start, now: start + away) == asks)
  }

  @Test("a clock that went backwards asks")
  func clockBackwards() {
    let settings = AppLockSettings(isEnabled: true, delay: .fifteenMinutes)
    #expect(AppLockPolicy.requiresUnlock(settings: settings, backgroundedAt: start, now: start - 1))
  }

  @Test("the privacy cover shows when the lock is on and the app is not active, or locked")
  func cover() {
    let on = AppLockSettings(isEnabled: true)
    let off = AppLockSettings(isEnabled: false)
    #expect(AppLockPolicy.showsPrivacyCover(settings: on, isActive: false, isLocked: false))
    #expect(AppLockPolicy.showsPrivacyCover(settings: on, isActive: true, isLocked: true))
    #expect(!AppLockPolicy.showsPrivacyCover(settings: on, isActive: true, isLocked: false))
    #expect(!AppLockPolicy.showsPrivacyCover(settings: off, isActive: false, isLocked: false))
    #expect(AppLockPolicy.showsPrivacyCover(settings: off, isActive: true, isLocked: true), "locked is always covered")
  }

  @Test("defaults: off for someone new (owner, 4 Dec), on as the build before had it; 1 minute (D2)")
  func defaults() {
    #expect(AppLockSettings.newUser == AppLockSettings(isEnabled: false, delay: .oneMinute))
    #expect(AppLockSettings.earlierDefault == AppLockSettings(isEnabled: true, delay: .oneMinute))
    #expect(AppLockDelay.default == .oneMinute)
    #expect(AppLockDelay.allCases.map(\.label) == ["Immediately", "After 1 minute", "After 15 minutes"])
  }

  @Test("in force: the choice, with a passcode alone enough")
  func effectiveChosen() {
    let off = AppLockSettings(isEnabled: false, delay: .fifteenMinutes)
    #expect(AppLockPolicy.effective(off, method: .faceID) == off)
    let on = AppLockSettings(isEnabled: true, delay: .immediately)
    #expect(AppLockPolicy.effective(on, method: .touchID) == on)
    #expect(AppLockPolicy.effective(on, method: .passcode) == on, "a passcode alone is enough")
  }

  @Test(
    "in force: no passcode means off, whatever the choice, keeping the delay",
    arguments: [AppLockSettings(isEnabled: true, delay: .immediately), AppLockSettings(isEnabled: false)])
  func effectiveNoPasscode(chosen: AppLockSettings) {
    let inForce = AppLockPolicy.effective(chosen, method: .unavailable)
    #expect(!inForce.isEnabled)
    #expect(inForce.delay == chosen.delay)
    #expect(!AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: nil, now: start))
  }

  @Test("only Face ID, Touch ID and Optic ID count as biometric")
  func biometric() {
    #expect([DeviceOwnerMethod.faceID, .touchID, .opticID].allSatisfy { $0.isBiometric })
    #expect(![DeviceOwnerMethod.passcode, .unavailable].contains { $0.isBiometric })
  }
}

/// A person on this iPhone (synthetic ids).
enum LockPeople {
  static let owner = "a1000000-0000-4000-8000-0000000000a1"
  static let other = "b2000000-0000-4000-8000-0000000000b2"
}

@Suite("App lock: the model")
@MainActor
struct AppLockModelTests {
  /// Nett opening with `LockPeople.owner` signed in, after this build has run before: `stored` is
  /// their choice (nil: none yet), and the gate has said who it is (as at every launch).
  func model(
    _ outcomes: [DeviceOwnerOutcome] = [], stored: AppLockSettings? = nil, method: DeviceOwnerMethod = .faceID
  ) -> (AppLockModel, FakeAuthenticator, TestClock, Preferences) {
    let preferences = Preferences.inMemory()
    preferences.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration)
    preferences.set(LockPeople.owner, for: PreferenceKeys.appLockUser)
    if let stored { preferences.set(stored, for: PreferenceKeys.appLock(userId: LockPeople.owner)) }
    let clock = TestClock()
    let auth = FakeAuthenticator(outcomes, method: method)
    let lock = AppLockModel(preferences: preferences, authenticator: auth, now: clock.now)
    lock.userDidChange(to: LockPeople.owner, restored: true)
    return (lock, auth, clock, preferences)
  }

  func stored(_ preferences: Preferences, _ user: String = LockPeople.owner) -> AppLockSettings? {
    preferences.value(PreferenceKeys.appLock(userId: user))
  }

  @Test("someone new to the lock: off, not locked, nothing asked, nothing written")
  func newUserOff() {
    let (lock, auth, _, preferences) = model([.success])
    #expect(lock.settings == AppLockSettings(isEnabled: false, delay: .oneMinute))
    #expect(!lock.isEnabled)
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
    #expect(stored(preferences) == nil, "the default is not stored as a choice")
    #expect(auth.reasons.isEmpty)
  }

  @Test("a stored off is respected: not locked at launch, no cover")
  func storedOff() {
    let (lock, _, _, _) = model(stored: AppLockSettings(isEnabled: false, delay: .fifteenMinutes))
    #expect(!lock.isEnabled)
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
    #expect(lock.settings.delay == .fifteenMinutes)
  }

  @Test("a stored on is respected, with its delay")
  func storedOn() async {
    let (lock, _, clock, _) = model([.success], stored: AppLockSettings(isEnabled: true, delay: .immediately))
    #expect(lock.isLocked)
    await lock.unlock()
    lock.didEnterBackground()
    clock.advance(by: 1)
    #expect(lock.didBecomeActive(), "Immediately asks again after a second away")
  }

  @Test("a stored choice that no longer decodes counts as on: a lock is never dropped by a format change")
  func undecodable() {
    let store = InMemoryPreferenceStore()
    let preferences = Preferences(store: store)
    preferences.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration)
    preferences.set(LockPeople.owner, for: PreferenceKeys.appLockUser)
    store.set(Data("not json".utf8), forKey: PreferenceKeys.appLock(userId: LockPeople.owner).name)
    let lock = AppLockModel(preferences: preferences, authenticator: FakeAuthenticator())
    #expect(lock.isLocked, "covered from launch")
    lock.userDidChange(to: LockPeople.owner, restored: true)
    #expect(lock.isEnabled)
    #expect(lock.isLocked)
  }

  @Test(
    "no passcode: off whatever the choice; never locked, never covered, nothing written",
    arguments: [nil, AppLockSettings(isEnabled: true, delay: .immediately)])
  func noPasscodeLaunch(stored: AppLockSettings?) {
    let (lock, auth, _, preferences) = model(stored: stored, method: .unavailable)
    #expect(!lock.isEnabled)
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
    #expect(!lock.didBecomeActive())
    #expect(self.stored(preferences) == stored, "the choice is kept for when a passcode is set")
    #expect(auth.reasons.isEmpty)
    #expect(lock.explanation == AppLockModel.noPasscodeExplanation)
  }

  @Test("no passcode: back after the delay still doesn't lock")
  func noPasscodeReturn() {
    let (lock, _, clock, _) = model(method: .unavailable)
    lock.didEnterBackground()
    clock.advance(by: 3600)
    #expect(!lock.didBecomeActive())
    #expect(!lock.isLocked)
  }

  @Test("a passcode removed while Nett was away (unlocked): not locked on return, never trapped")
  func passcodeRemovedWhileAway() async {
    let (lock, auth, clock, _) = model([.success], stored: AppLockSettings(isEnabled: true))
    await lock.unlock()
    lock.didEnterBackground()
    auth.setMethod(.unavailable)
    clock.advance(by: 120)
    #expect(!lock.didBecomeActive())
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
  }

  @Test("a passcode set later brings the choice back: locked on the next return after the delay")
  func passcodeSetLater() {
    let (lock, auth, clock, _) = model(stored: AppLockSettings(isEnabled: true), method: .unavailable)
    #expect(!lock.isLocked)
    auth.setMethod(.faceID)
    #expect(lock.isEnabled)
    lock.didEnterBackground()
    clock.advance(by: 60)
    #expect(lock.didBecomeActive())
    #expect(lock.isLocked)
  }

  @Test("the explanation names the method, or says why the lock is off")
  func explanation() {
    #expect(model(method: .faceID).0.explanation == "The lock asks for Face ID when Nett opens and when you come back to it.")
    #expect(model(method: .passcode).0.explanation == "The lock asks for passcode when Nett opens and when you come back to it.")
    #expect(
      model(method: .unavailable).0.explanation
        == "This iPhone has no passcode, so Nett can't lock. Set a passcode in the iPhone's Settings to use the lock.")
  }

  @Test("on: locked at launch; Face ID unlocks")
  func launchLocked() async {
    let (lock, auth, _, _) = model([.success], stored: AppLockSettings(isEnabled: true))
    #expect(lock.isLocked)
    #expect(lock.showsPrivacyCover(isActive: true))
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(auth.reasons == ["Unlock Nett"])
  }

  @Test("cancelling stays locked and says nothing; a failure says so")
  func cancelAndFail() async {
    let (lock, _, _, _) = model([.cancelled, .failed], stored: AppLockSettings(isEnabled: true))
    await lock.unlock()
    #expect(lock.isLocked)
    #expect(lock.message == nil)
    await lock.unlock()
    #expect(lock.isLocked)
    #expect(lock.message == "That didn't work. Try again.")
  }

  @Test("back within the delay: still unlocked; after it: locked")
  func returnTiming() async {
    let (lock, _, clock, _) = model([.success], stored: AppLockSettings(isEnabled: true, delay: .oneMinute))
    await lock.unlock()
    lock.didEnterBackground()
    clock.advance(by: 30)
    #expect(!lock.didBecomeActive())
    #expect(!lock.isLocked)
    lock.didEnterBackground()
    clock.advance(by: 60)
    #expect(lock.didBecomeActive())
    #expect(lock.isLocked)
  }

  @Test("the delay runs from the first background, not the last flicker")
  func firstBackgroundCounts() async {
    let (lock, _, clock, _) = model([.success], stored: AppLockSettings(isEnabled: true, delay: .oneMinute))
    await lock.unlock()
    lock.didEnterBackground()
    clock.advance(by: 50)
    lock.didEnterBackground()
    clock.advance(by: 20)
    #expect(lock.didBecomeActive())
  }

  @Test("becoming active without having been in the background changes nothing")
  func activeOnly() async {
    let (lock, _, _, _) = model([.success], stored: AppLockSettings(isEnabled: true, delay: .immediately))
    await lock.unlock()
    #expect(!lock.didBecomeActive())
    #expect(!lock.isLocked)
  }

  @Test("turning it on asks first and is remembered; cancelling leaves it off")
  func turnOn() async {
    let (lock, auth, _, preferences) = model([.cancelled, .success], stored: AppLockSettings(isEnabled: false))
    await lock.setEnabled(true)
    #expect(!lock.settings.isEnabled)
    #expect(lock.message == nil)
    await lock.setEnabled(true)
    #expect(lock.settings.isEnabled)
    #expect(stored(preferences)?.isEnabled == true)
    #expect(auth.reasons == ["Turn on the lock for Nett", "Turn on the lock for Nett"])
    #expect(!lock.isLocked, "turning it on does not lock the open app")
  }

  @Test("turning it off asks too; a failure changes nothing")
  func turnOff() async {
    let (lock, auth, _, _) = model([.success, .failed, .success], stored: AppLockSettings(isEnabled: true))
    await lock.unlock()
    await lock.setEnabled(false)
    #expect(lock.settings.isEnabled)
    #expect(lock.message == "That didn't work, so nothing changed.")
    await lock.setEnabled(false)
    #expect(!lock.settings.isEnabled)
    #expect(auth.reasons.last == "Turn off the lock for Nett")
  }

  @Test(
    "without a passcode it cannot be turned on, even when the choice is on, and nothing is asked",
    arguments: [nil, AppLockSettings(isEnabled: false), AppLockSettings(isEnabled: true)])
  func noPasscode(stored: AppLockSettings?) async {
    let (lock, auth, _, preferences) = model([], stored: stored, method: .unavailable)
    await lock.setEnabled(true)
    #expect(!lock.isEnabled)
    #expect(lock.message == "Set a passcode in the iPhone's Settings first.")
    #expect(auth.reasons.isEmpty)
    #expect(self.stored(preferences) == stored)
  }

  @Test("without a passcode, turning it off asks nothing, says nothing and keeps the choice")
  func noPasscodeOff() async {
    let stored = AppLockSettings(isEnabled: true, delay: .fifteenMinutes)
    let (lock, auth, _, preferences) = model([.success], stored: stored, method: .unavailable)
    await lock.setEnabled(false)
    #expect(auth.reasons.isEmpty)
    #expect(lock.message == nil)
    #expect(self.stored(preferences) == stored)
  }

  @Test("a passcode removed while locked lets the owner in and turns the lock off")
  func passcodeRemoved() async {
    let (lock, _, _, preferences) = model([.unavailable], stored: AppLockSettings(isEnabled: true))
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(!lock.settings.isEnabled)
    #expect(stored(preferences)?.isEnabled == false)
  }

  @Test("the delay is saved without asking")
  func delay() {
    let (lock, auth, _, preferences) = model()
    lock.setDelay(.fifteenMinutes)
    #expect(lock.settings.delay == .fifteenMinutes)
    #expect(stored(preferences)?.delay == .fifteenMinutes)
    #expect(auth.reasons.isEmpty)
  }

  @Test("the unlock button names the method")
  func label() {
    #expect(model(method: .faceID).0.unlockLabel == "Unlock with Face ID")
    #expect(model(method: .touchID).0.unlockLabel == "Unlock with Touch ID")
    #expect(model(method: .passcode).0.unlockLabel == "Unlock with passcode")
  }
}

#if canImport(LocalAuthentication)
  import LocalAuthentication

  @Suite("App lock: LocalAuthentication")
  struct LocalAuthenticatorTests {
    @Test("cancels stay quiet, no passcode is unavailable, the rest failed")
    func mapping() {
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .userCancel) == .cancelled)
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .systemCancel) == .cancelled)
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .appCancel) == .cancelled)
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .passcodeNotSet) == .unavailable)
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .authenticationFailed) == .failed)
      #expect(LocalDeviceOwnerAuthenticator.outcome(for: .biometryLockout) == .failed)
    }

    @Test("Face ID hardware with nothing enrolled, or not allowed for Nett, is the passcode; locked out is still Face ID")
    func method() {
      typealias Auth = LocalDeviceOwnerAuthenticator
      #expect(Auth.method(biometryType: .faceID, refusal: nil) == .faceID)
      #expect(Auth.method(biometryType: .touchID, refusal: nil) == .touchID)
      #expect(Auth.method(biometryType: .faceID, refusal: .biometryNotEnrolled) == .passcode)
      #expect(Auth.method(biometryType: .faceID, refusal: .biometryNotAvailable) == .passcode)
      #expect(Auth.method(biometryType: .faceID, refusal: .biometryLockout) == .faceID)
      #expect(Auth.method(biometryType: .none, refusal: nil) == .passcode)
    }
  }
#endif
