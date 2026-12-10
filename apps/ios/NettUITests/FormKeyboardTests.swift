import XCTest

/// Owner, 9 Dec 2026: in Add account the identifier fields open a number pad, which has no return
/// key, so it could not be put away, and the primary button sat under it, out of reach. It also
/// happened after setting the starting balance and going back.
final class FormKeyboardTests: XCTestCase {
  @MainActor
  func testNumberPadHasNextAndDoneAndPrimaryStaysAboveIt() {
    let app = PreviewApp.addAccountWithCardEnding("4821")
    XCTAssertTrue(app.buttons["keyboard-next"].waitForExistence(timeout: 5), "the card number pad has no Next")
    Evidence.capture("add-account-card-ending-keyboard", in: self)
    PrimaryAction.assertReachable(app, "card ending focused")

    app.buttons["keyboard-next"].tap()
    let number = app.textFields["add-account-number"]
    XCTAssertTrue(eventually { app.buttons["keyboard-done"].exists }, "Next did not move to the account number")
    number.typeText("0012345678")
    PrimaryAction.assertReachable(app, "account number focused")

    app.buttons["keyboard-done"].tap()
    XCTAssertTrue(eventually { !app.keyboards.firstMatch.exists }, "Done did not put the number pad away")
    PrimaryAction.assertReachable(app, "after Done")
  }

  @MainActor
  func testBackFromTheStartingBalanceKeepsThePrimaryReachable() {
    let app = PreviewApp.addAccountWithCardEnding("4821")

    // The number pad stays up: the page opens from a form whose pad is showing, as in the report.
    let balance = app.buttons["add-account-starting-balance"]
    XCTAssertTrue(
      app.tapWhereVisible(balance), "no starting balance row above the button")
    for key in ["1", "2", "5", "0", "0"] {
      XCTAssertTrue(app.buttons[key].waitForExistence(timeout: 3), "no \(key) key on the amount pad")
      app.buttons[key].tap()
    }
    Evidence.capture("add-account-starting-balance", in: self)
    app.tapBack()
    settle()
    Evidence.capture("add-account-back-from-balance", in: self)
    PrimaryAction.assertReachable(app, "back from the starting balance")
  }

  @MainActor
  func testBackFromTheBankPickerKeepsThePrimaryReachable() {
    let app = PreviewApp.addAccountWithCardEnding("4821")
    let bank = app.buttons["add-account-institution"]
    XCTAssertTrue(app.scrollTo(bank, toward: .above), "no bank row")
    bank.tap()
    XCTAssertTrue(app.navigationBars["Choose a bank"].waitForExistence(timeout: 5), "the bank picker did not open")
    settle(0.8)
    app.tapBack()
    settle()
    Evidence.capture("add-account-back-from-picker", in: self)
    PrimaryAction.assertReachable(app, "back from the bank picker")
  }
}
