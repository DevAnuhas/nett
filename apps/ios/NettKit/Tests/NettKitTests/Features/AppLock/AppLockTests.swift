import Foundation
import Synchronization
import Testing

@testable import NettKit

/// A scripted Face ID: answers each ask with the next outcome and records the reasons.
final class FakeAuthenticator: DeviceOwnerAuthenticating {
  private let state: Mutex<(outcomes: [DeviceOwnerOutcome], reasons: [String])>
  private let available: DeviceOwnerMethod

  init(_ outcomes: [DeviceOwnerOutcome] = [], method: DeviceOwnerMethod = .faceID) {
    state = Mutex((outcomes, []))
    available = method
  }

  func method() -> DeviceOwnerMethod { available }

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
    #expect(AppLockPolicy.showsPrivacyCover(settings: on, isActive: false, isLocked: false))
    #expect(AppLockPolicy.showsPrivacyCover(settings: on, isActive: true, isLocked: true))
    #expect(!AppLockPolicy.showsPrivacyCover(settings: on, isActive: true, isLocked: false))
    #expect(!AppLockPolicy.showsPrivacyCover(settings: .default, isActive: false, isLocked: false))
  }

  @Test("defaults: off, after 1 minute (proposed)")
  func defaults() {
    #expect(AppLockSettings.default == AppLockSettings(isEnabled: false, delay: .oneMinute))
    #expect(AppLockDelay.allCases.map(\.label) == ["Immediately", "After 1 minute", "After 15 minutes"])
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

  @Test("off by default: not locked at launch, no cover")
  func offByDefault() {
    let (lock, _, _, _) = model()
    #expect(!lock.settings.isEnabled)
    #expect(!lock.isLocked)
    #expect(!lock.showsPrivacyCover(isActive: false))
  }

  @Test("on: locked at launch; Face ID unlocks")
  func launchLocked() async {
    let (lock, auth, _, _) = model([.success], stored: AppLockSettings(isEnabled: true))
    #expect(lock.isLocked)
    #expect(lock.showsPrivacyCover(isActive: true))
    await lock.unlock()
    #expect(!lock.isLocked)
    #expect(auth.reasons == ["Unlock nett"])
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
    let (lock, auth, _, preferences) = model([.cancelled, .success])
    await lock.setEnabled(true)
    #expect(!lock.settings.isEnabled)
    #expect(lock.message == nil)
    await lock.setEnabled(true)
    #expect(lock.settings.isEnabled)
    #expect(preferences.value(PreferenceKeys.appLock)?.isEnabled == true)
    #expect(auth.reasons == ["Turn on the lock for nett", "Turn on the lock for nett"])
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
    #expect(auth.reasons.last == "Turn off the lock for nett")
  }

  @Test("without a passcode it cannot be turned on, and nothing is asked")
  func noPasscode() async {
    let (lock, auth, _, _) = model([], method: .unavailable)
    await lock.setEnabled(true)
    #expect(!lock.settings.isEnabled)
    #expect(lock.message == "Set a passcode in the iPhone's Settings first.")
    #expect(auth.reasons.isEmpty)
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
