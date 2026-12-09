import XCTest

/// Every screen the preview opens by name, captured at the top and scrolled, for review on the
/// sizes, appearances and text sizes the job runs (`scripts/ci/ios-screens.sh`). The list is
/// NettKit's `PreviewRoute.names`; `PreviewRouteTests` fails when the two differ.
final class ScreenTourTests: XCTestCase {
  static let screens = [
    "home", "timeline", "questions", "more", "accounts", "import", "spending", "people", "plan", "rules", "settings",
    "ai-settings", "memory", "notifications", "devices", "passkeys", "agents", "activity-log", "track-from", "add",
    "cash-wallet", "add-account",
  ]

  @MainActor
  func testEveryScreen() {
    for screen in Self.screens {
      let app = PreviewApp.launch(screen)
      XCTAssertTrue(TabBar.home(app).waitForExistence(timeout: 20), "\(screen): the app did not open")
      settle()
      Evidence.capture("\(screen)", in: self)
      app.swipeUp()
      settle(0.8)
      Evidence.capture("\(screen)-scrolled", in: self)
      app.terminate()
    }
  }

  /// Home's bottom, where the last account rows meet the floating bar.
  @MainActor
  func testHomeToTheEnd() {
    let app = PreviewApp.launch("home")
    XCTAssertTrue(TabBar.home(app).waitForExistence(timeout: 20))
    settle()
    for _ in 0..<4 { app.swipeUp() }
    settle(0.8)
    Evidence.capture("home-end", in: self)
    TabBar.assertAtBottom(app, "Home scrolled to the end")
  }

  /// The bank picker: logos, the monogram fallback and the rows' text.
  @MainActor
  func testBankPicker() {
    let app = PreviewApp.launch("add-account")
    let bank = app.buttons["add-account-institution"]
    XCTAssertTrue(bank.waitForExistence(timeout: 20))
    bank.tap()
    settle()
    Evidence.capture("bank-picker", in: self)
    app.swipeUp()
    settle(0.8)
    Evidence.capture("bank-picker-scrolled", in: self)
  }
}
