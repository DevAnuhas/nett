import Foundation
import Observation

/// How long each part of the launch splash takes (owner: "Mark + 'Nett' wordmark", "Brief animated
/// mark", 4 Dec 2026). The values are PROPOSED (docs/ios/DECISIONS-FOR-OWNER.md).
public struct SplashTiming: Sendable, Equatable {
  /// The wordmark eases in under the mark. Also the shortest time the splash shows, even when the
  /// app is ready sooner (the owner chose a brief animation over a flash).
  public var reveal: TimeInterval
  /// The splash fades into the app (a cut with Reduce Motion).
  public var fade: TimeInterval
  /// By then the splash is gone, ready or not: a slow session restore never keeps it up.
  public var cap: TimeInterval

  public init(reveal: TimeInterval, fade: TimeInterval, cap: TimeInterval) {
    self.reveal = reveal
    self.fade = fade
    self.cap = cap
  }

  public static let standard = SplashTiming(reveal: 0.6, fade: 0.3, cap: 2.0)
}

/// The launch splash between the static launch screen and the app: its first frame is the launch
/// screen (the mark alone on the page colour), then the wordmark eases in, and once the app below
/// knows where it goes (sign-in, setup or the tabs) the splash fades into it. With Reduce Motion
/// nothing moves: the wordmark shows at once and the splash cuts to the app.
///
/// Cold launch only. The view reports when it appeared (`start`), the app reports when it is ready
/// (`appIsReady`) and when the scene went to the background (`skip`); `tick` moves on once
/// `nextDeadline` has passed. Time comes from the injected clock, so tests never sleep.
@MainActor
@Observable
public final class SplashModel {
  public enum Stage: Equatable, Sendable {
    /// The first frame: exactly the launch screen (with Reduce Motion, the wordmark too).
    case launch
    /// The wordmark eases in under the mark.
    case revealing
    /// Shown in full while the app is not ready yet (up to the cap).
    case waiting
    /// Fading into the app.
    case leaving
    /// Gone.
    case finished
  }

  public private(set) var stage: Stage = .launch
  public let reduceMotion: Bool
  public let timing: SplashTiming

  private let now: @Sendable () -> Date
  private var startedAt: Date?
  private var leavingSince: Date?
  private var appReady = false

  public init(
    reduceMotion: Bool, timing: SplashTiming = .standard, now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.reduceMotion = reduceMotion
    self.timing = timing
    self.now = now
  }

  /// Covers the app: everything but `finished`. Links, the lock's prompt and sheets wait for it.
  public var isShowing: Bool { stage != .finished }

  /// The wordmark is on screen: from the reveal on, or at once with Reduce Motion.
  public var showsWordmark: Bool {
    switch stage {
    case .launch: reduceMotion
    case .revealing, .waiting, .leaving, .finished: true
    }
  }

  /// When `tick` next has something to do (the view waits until then); nil when nothing is timed.
  public var nextDeadline: Date? {
    switch stage {
    case .launch, .finished:
      nil
    case .revealing:
      startedAt.map { $0 + timing.reveal }
    case .waiting:
      startedAt.map { $0 + latestLeave }
    case .leaving:
      leavingSince.map { $0 + timing.fade }
    }
  }

  /// The first frame is on screen: the reveal starts. Only once.
  public func start() {
    guard stage == .launch else { return }
    startedAt = now()
    stage = .revealing
  }

  /// The app below knows where it goes. The splash leaves once the reveal has played.
  public func appIsReady() {
    appReady = true
    if stage == .waiting { leave() }
  }

  /// Time passed: takes every step whose deadline is reached (several when the wait was long).
  public func tick() {
    while let deadline = nextDeadline, now() >= deadline {
      switch stage {
      case .revealing:
        if appReady { leave() } else { stage = .waiting }
      case .waiting:
        leave()
      case .leaving:
        stage = .finished
      case .launch, .finished:
        return
      }
    }
  }

  /// The scene went to the background: gone at once, so the app switcher shows the app (or the
  /// lock's privacy cover), never the splash, and a return never replays it.
  public func skip() {
    stage = .finished
  }

  /// The splash starts leaving by then: the cap, less the fade, so it is gone at the cap.
  private var latestLeave: TimeInterval {
    max(timing.reveal, timing.cap - (reduceMotion ? 0 : timing.fade))
  }

  private func leave() {
    if reduceMotion {
      stage = .finished
    } else {
      leavingSince = now()
      stage = .leaving
    }
  }
}

extension AppGateModel.Phase {
  /// The gate knows which screen to show: sign-in, setup or the tabs (no longer restoring the
  /// session or loading the profile). The splash may leave.
  public var isSettled: Bool {
    switch self {
    case .starting, .loading: false
    case .signedOut, .onboarding, .ready: true
    }
  }
}
