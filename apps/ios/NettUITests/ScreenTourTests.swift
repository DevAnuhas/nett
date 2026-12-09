import XCTest

/// Screens that need a gesture to reach, captured for review. Every screen the preview opens by
/// name is captured from the host instead (scripts/ci/ios-screens.sh, from NettUITests/screens.txt):
/// launching through XCUITest took about a minute a screen.
final class ScreenTourTests: XCTestCase {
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
