import XCTest

/// Owner, 9 Dec 2026: after going back from a form, the tab bar and Add sometimes floated mid-screen
/// over Home's rows, with empty space below. Each path that raises a keyboard and leaves it must
/// bring the bar back to the bottom.
final class TabBarPlacementTests: XCTestCase {
  @MainActor
  func testRestsAtTheBottomOnLaunch() {
    let app = PreviewApp.launch()
    TabBar.assertAtBottom(app, "launch")
  }

  @MainActor
  func testBackFromAPushedScreenWithTheKeyboardUp() {
    let app = PreviewApp.launch("settings")
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 20))
    field.tap()
    field.typeText(" ")
    XCTAssertTrue(eventually { app.keyboards.firstMatch.exists })
    XCTAssertTrue(eventually { !TabBar.home(app).isHittable }, "the bar stayed tappable under the keyboard")
    app.tapBack()
    settle()
    Evidence.capture("tabbar-back-from-settings-keyboard", in: self)
    TabBar.assertAtBottom(app, "back from Settings with the keyboard up")
    app.swipeUp()
    settle(0.8)
    TabBar.assertAtBottom(app, "Home scrolled after that")
  }

  @MainActor
  func testSwipeBackFromAPushedScreenWithTheKeyboardUp() {
    let app = PreviewApp.launch("settings")
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 20))
    field.tap()
    field.typeText(" ")
    let edge = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
    edge.press(forDuration: 0.05, thenDragTo: app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
    settle()
    Evidence.capture("tabbar-swipe-back-from-settings-keyboard", in: self)
    TabBar.assertAtBottom(app, "swiped back from Settings with the keyboard up")
  }

  @MainActor
  func testAfterCancellingAFormWithTheNumberPadUp() {
    let app = PreviewApp.launch("add-account")
    let card = app.textFields["add-account-card-ending"]
    XCTAssertTrue(card.waitForExistence(timeout: 20))
    card.tap()
    card.typeText("12")
    app.buttons["Cancel"].firstMatch.tap()
    settle()
    TabBar.assertAtBottom(app, "Add account cancelled with the number pad up")
    for _ in 0..<3 { app.swipeUp() }
    settle(0.8)
    Evidence.capture("tabbar-after-add-account-cancel-scrolled", in: self)
    TabBar.assertAtBottom(app, "Home scrolled after that")
  }

  @MainActor
  func testAfterSearchingTheTimeline() {
    let app = PreviewApp.launch("timeline")
    let search = app.searchFields.firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 20))
    search.tap()
    search.typeText("cafe")
    XCTAssertTrue(eventually { app.keyboards.firstMatch.exists })
    app.buttons["Cancel"].firstMatch.tap()
    settle()
    Evidence.capture("tabbar-after-timeline-search", in: self)
    TabBar.assertAtBottom(app, "Timeline search cancelled")
  }
}
