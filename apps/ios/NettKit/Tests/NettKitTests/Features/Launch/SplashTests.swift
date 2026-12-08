import Foundation
import Testing

@testable import NettKit

@Suite("Launch: the splash")
@MainActor
struct SplashTests {
  func splash(reduceMotion: Bool = false) -> (SplashModel, TestClock) {
    let clock = TestClock()
    return (SplashModel(reduceMotion: reduceMotion, now: clock.now), clock)
  }

  /// Moves the clock exactly onto the splash's next deadline (adding the parts of a duration one by
  /// one can land a rounding error short of it).
  func reach(_ splash: SplashModel, _ clock: TestClock) throws {
    let deadline = try #require(splash.nextDeadline)
    clock.advance(by: deadline.timeIntervalSince(clock.date))
  }

  @Test("timing: a 0.6 s reveal, a 0.3 s fade, gone by 2 s (proposed)")
  func standardTiming() {
    #expect(SplashTiming.standard == SplashTiming(reveal: 0.6, fade: 0.3, cap: 2.0))
  }

  @Test("the first frame is the launch screen: the mark alone, covering the app, nothing timed")
  func firstFrame() {
    let (splash, _) = splash()
    #expect(splash.stage == .launch)
    #expect(splash.isShowing)
    #expect(!splash.showsWordmark)
    #expect(splash.nextDeadline == nil)
  }

  @Test("a fast app still gets the brief reveal, then the fade")
  func fastApp() throws {
    let (splash, clock) = splash()
    splash.start()
    splash.appIsReady()
    #expect(splash.stage == .revealing)
    #expect(splash.showsWordmark)
    #expect(splash.nextDeadline == clock.date + 0.6)
    clock.advance(by: 0.5)
    splash.tick()
    #expect(splash.stage == .revealing, "nothing happens before the deadline")
    try reach(splash, clock)
    splash.tick()
    #expect(splash.stage == .leaving)
    #expect(splash.isShowing)
    #expect(splash.nextDeadline == clock.date + 0.3)
    clock.advance(by: 0.3)
    splash.tick()
    #expect(splash.stage == .finished)
    #expect(!splash.isShowing)
    #expect(splash.nextDeadline == nil)
  }

  @Test("ready before the first frame counts once the reveal has played")
  func readyBeforeStart() {
    let (splash, clock) = splash()
    splash.appIsReady()
    #expect(splash.stage == .launch)
    splash.start()
    clock.advance(by: 0.6)
    splash.tick()
    #expect(splash.stage == .leaving)
  }

  @Test("a slower app: the splash waits in full, then leaves as soon as the app is ready")
  func slowerApp() {
    let (splash, clock) = splash()
    let started = clock.date
    splash.start()
    clock.advance(by: 0.6)
    splash.tick()
    #expect(splash.stage == .waiting)
    #expect(splash.nextDeadline == started + 1.7, "it leaves by 1.7 s so it is gone at 2 s")
    clock.advance(by: 0.4)
    splash.appIsReady()
    #expect(splash.stage == .leaving)
    clock.advance(by: 0.3)
    splash.tick()
    #expect(splash.stage == .finished)
  }

  @Test("a slow restore never keeps it up: gone by 2 s, ready or not")
  func cap() throws {
    let (splash, clock) = splash()
    splash.start()
    clock.advance(by: 1.69)
    splash.tick()
    #expect(splash.stage == .waiting)
    try reach(splash, clock)
    splash.tick()
    #expect(splash.stage == .leaving)
    clock.advance(by: 0.3)
    splash.tick()
    #expect(splash.stage == .finished)
    splash.appIsReady()
    #expect(splash.stage == .finished, "readiness after the cap changes nothing")
  }

  @Test("a late tick takes every step it missed")
  func lateTick() {
    let (splash, clock) = splash()
    splash.start()
    clock.advance(by: 30)
    splash.tick()
    #expect(splash.stage == .leaving, "the fade still plays from now")
    #expect(splash.nextDeadline == clock.date + 0.3)
  }

  @Test("Reduce Motion: the wordmark shows at once, nothing fades, and it cuts once ready")
  func reduceMotion() {
    let (splash, clock) = splash(reduceMotion: true)
    #expect(splash.showsWordmark, "the wordmark is on the first frame")
    splash.start()
    splash.appIsReady()
    clock.advance(by: 0.6)
    splash.tick()
    #expect(splash.stage == .finished, "a cut, no fade")
  }

  @Test("Reduce Motion, slow app: cuts as soon as it is ready")
  func reduceMotionReady() {
    let (splash, clock) = splash(reduceMotion: true)
    splash.start()
    clock.advance(by: 0.6)
    splash.tick()
    #expect(splash.stage == .waiting)
    splash.appIsReady()
    #expect(splash.stage == .finished)
  }

  @Test("Reduce Motion, slow restore: cut at 2 s")
  func reduceMotionCap() throws {
    let (splash, clock) = splash(reduceMotion: true)
    let started = clock.date
    splash.start()
    clock.advance(by: 0.6)
    splash.tick()
    #expect(splash.nextDeadline == started + 2.0)
    clock.advance(by: 1.3)
    splash.tick()
    #expect(splash.stage == .waiting)
    try reach(splash, clock)
    splash.tick()
    #expect(splash.stage == .finished)
  }

  @Test(
    "the background ends it at once, whatever the stage, and it never plays again",
    arguments: [SplashModel.Stage.launch, .revealing, .waiting, .leaving])
  func background(at stage: SplashModel.Stage) {
    let (splash, clock) = splash()
    if stage != .launch { splash.start() }
    if stage == .waiting || stage == .leaving {
      clock.advance(by: 0.6)
      splash.tick()
    }
    if stage == .leaving { splash.appIsReady() }
    #expect(splash.stage == stage)
    splash.skip()
    #expect(splash.stage == .finished)
    #expect(!splash.isShowing)
    splash.start()
    #expect(splash.stage == .finished)
  }

  @Test("start runs once: a second appearance does not restart the reveal")
  func startOnce() {
    let (splash, clock) = splash()
    splash.start()
    let deadline = splash.nextDeadline
    clock.advance(by: 0.3)
    splash.start()
    #expect(splash.nextDeadline == deadline)
  }

  @Test("a cap shorter than the reveal still plays the reveal, then leaves at once")
  func shortCap() throws {
    let clock = TestClock()
    let splash = SplashModel(reduceMotion: false, timing: SplashTiming(reveal: 0.6, fade: 0.3, cap: 0.5), now: clock.now)
    splash.start()
    clock.advance(by: 0.5)
    splash.tick()
    #expect(splash.stage == .revealing)
    try reach(splash, clock)
    splash.tick()
    #expect(splash.stage == .leaving)
  }

  @Test("the gate settles once it knows the screen: sign-in, setup or the tabs")
  func settled() {
    #expect(!AppGateModel.Phase.starting.isSettled)
    #expect(!AppGateModel.Phase.loading.isSettled)
    #expect(AppGateModel.Phase.signedOut.isSettled)
    #expect(AppGateModel.Phase.onboarding.isSettled)
    #expect(AppGateModel.Phase.ready.isSettled)
  }
}
