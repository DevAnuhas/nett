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

  @Test("defaults: on, asks again after 1 minute (owner, D2)")
  func defaults() {
    #expect(AppLockSettings.default == AppLockSettings(isEnabled: true, delay: .oneMinute))
    #expect(AppLockDelay.default == .oneMinute)
    #expect(AppLockDelay.allCases.map(\.label) == ["Immediately", "After 1 minute", "After 15 minutes"])
  }

  @Test("in force: nothing stored is the default (on); a stored choice wins")
  func effectiveStored() {
    #expect(AppLockPolicy.effective(stored: nil, method: .faceID) == AppLockSettings(isEnabled: true, delay: .oneMinute))
    let off = AppLockSettings(isEnabled: false, delay: .fifteenMinutes)
    #expect(AppLockPolicy.effective(stored: off, method: .faceID) == off)
    let on = AppLockSettings(isEnabled: true, delay: .immediately)
    #expect(AppLockPolicy.effective(stored: on, method: .touchID) == on)
    #expect(AppLockPolicy.effective(stored: on, method: .passcode) == on, "a passcode alone is enough")
  }

  @Test(
    "in force: no passcode means off, whatever is stored, keeping the delay",
    arguments: [nil, AppLockSettings(isEnabled: true, delay: .immediately), AppLockSettings(isEnabled: false)])
  func effectiveNoPasscode(stored: AppLockSettings?) {
    let inForce = AppLockPolicy.effective(stored: stored, method: .unavailable)
    #expect(!inForce.isEnabled)
    #expect(inForce.delay == (stored ?? .default).delay)
    #expect(!AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: nil, now: start))
  }
}

@Suite("App lock: the model")
@MainActor
struct AppLockModelTests {
  func model(
    _ outcomes: [DeviceOwnerOutcome] = [], stored: AppLockSettings? = nil, method: DeviceOwnerMethod = .faceID
  ) -> (AppLockModel, FakeAuthenticator, TestClock, Preferences) {
    let preferences = Preferences.inMemory()
    if let stored { preferences.set(stored, for: PreferenceKeys.appLock) }
    let clock = TestClock()
    let auth = FakeAuthenticator(outcomes, method: method)
    return (AppLockModel(preferences: preferences, authenticator: auth, now: clock.now), auth, clock, preferences)
  }

  @Test("on by default: a new install (nothing stored) is locked at launch, covered, and writes nothing")
  func onByDefault() async {
    let (lock, auth, _, preferences) = model([.success])
    #expect(lock.settings == AppLockSettings(isEnabled: true, delay: .oneMinute))
    #expect(lock.isEnabled)
    #expect(lock.isLocked)
    #expect(lock.showsPrivacyCover(isActive: true))
    #expect(preferences.value(PreferenceKeys.appLock) == nil, "the default is not stored as a choice")
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(auth.reasons == ["Unlock Nett"])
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

  @Test("a stored choice that no longer decodes counts as nothing stored: on")
  func undecodable() {
    let store = InMemoryPreferenceStore()
    store.set(Data("not json".utf8), forKey: PreferenceKeys.appLock.name)
    let lock = AppLockModel(preferences: Preferences(store: store), authenticator: FakeAuthenticator())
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
    #expect(preferences.value(PreferenceKeys.appLock) == stored, "the choice is kept for when a passcode is set")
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

  @Test("a passcode removed while nett was away (unlocked): not locked on return, never trapped")
  func passcodeRemovedWhileAway() async {
    let (lock, auth, clock, _) = model([.success])
    await lock.unlock()
    lock.didEnterBackground()
    auth.setMethod(.unavailable)
    clock.advance(by: 120)
    #expect(!lock.didBecomeActive())
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
  }

  @Test("a passcode set later brings the default back: locked on the next return after the delay")
  func passcodeSetLater() {
    let (lock, auth, clock, _) = model(method: .unavailable)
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
    #expect(preferences.value(PreferenceKeys.appLock)?.isEnabled == true)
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
    #expect(preferences.value(PreferenceKeys.appLock) == stored)
  }

  @Test("without a passcode, turning it off asks nothing, says nothing and keeps the choice")
  func noPasscodeOff() async {
    let stored = AppLockSettings(isEnabled: true, delay: .fifteenMinutes)
    let (lock, auth, _, preferences) = model([.success], stored: stored, method: .unavailable)
    await lock.setEnabled(false)
    #expect(auth.reasons.isEmpty)
    #expect(lock.message == nil)
    #expect(preferences.value(PreferenceKeys.appLock) == stored)
  }

  @Test("a passcode removed while locked lets the owner in and turns the lock off")
  func passcodeRemoved() async {
    let (lock, _, _, preferences) = model([.unavailable], stored: AppLockSettings(isEnabled: true))
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(!lock.settings.isEnabled)
    #expect(preferences.value(PreferenceKeys.appLock)?.isEnabled == false)
  }

  @Test("the delay is saved without asking")
  func delay() {
    let (lock, auth, _, preferences) = model()
    lock.setDelay(.fifteenMinutes)
    #expect(lock.settings.delay == .fifteenMinutes)
    #expect(preferences.value(PreferenceKeys.appLock)?.delay == .fifteenMinutes)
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
  }
#endif
