import XCTest

/// Review of #117, 10 Dec 2026: a tap on a field's label focuses the field (`LabeledFieldRow`). It
/// did not on Notifications' threshold, whose field sat in a stack with its "Rs", and nothing
/// checked it on a running app. One plain row, and the row with a prefix.
final class LabelFocusTests: XCTestCase {
  @MainActor
  func testTappingTheNameLabelFocusesTheName() {
    assertLabelFocuses(screen: "settings", what: "Profile's name")
  }

  @MainActor
  func testTappingTheThresholdLabelFocusesTheThreshold() {
    assertLabelFocuses(screen: "notifications", what: "the large amount threshold")
  }

  @MainActor
  private func assertLabelFocuses(screen: String, what: String, file: StaticString = #filePath, line: UInt = #line) {
    let app = PreviewApp.launch(screen)
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 20), "\(what): no field on \(screen)", file: file, line: line)
    XCTAssertTrue(app.scrollTo(field), "\(what): the field never came on screen", file: file, line: line)
    app.lift(field)
    XCTAssertFalse(field.hasKeyboardFocus, "\(what): focused before any tap", file: file, line: line)
    XCTAssertTrue(app.tapLabel(of: field), "\(what): no row holds the field", file: file, line: line)
    XCTAssertTrue(
      eventually(5) { field.hasKeyboardFocus }, "\(what): a tap on its label did not focus the field", file: file,
      line: line)
  }
}
