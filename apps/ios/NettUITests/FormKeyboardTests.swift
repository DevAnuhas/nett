import XCTest

/// Owner, 9 Dec 2026: in Add account the identifier fields open a number pad, which has no return
/// key, so it could not be put away, and the primary button sat under it, out of reach. It also
/// happened after setting the starting balance and going back.
final class FormKeyboardTests: XCTestCase {
  @MainActor
  func testNumberPadHasNextAndDoneAndPrimaryStaysAboveIt() {
    let app = PreviewApp.launch("add-account")
    let card = app.textFields["add-account-card-ending"]
    XCTAssertTrue(TabBar.home(app).waitForExistence(timeout: 20), "the app did not open")
    XCTAssertTrue(app.scrollTo(card), "no card ending field")
    XCTAssertTrue(app.focus(card), "the card ending field never took the keyboard")
    card.typeText("4821")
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
    let app = PreviewApp.launch("add-account")
    let card = app.textFields["add-account-card-ending"]
    XCTAssertTrue(TabBar.home(app).waitForExistence(timeout: 20), "the app did not open")
    XCTAssertTrue(app.scrollTo(card), "no card ending field")
    XCTAssertTrue(app.focus(card), "the card ending field never took the keyboard")
    card.typeText("4821")

    let balance = app.buttons["add-account-starting-balance"]
    XCTAssertTrue(balance.waitForExistence(timeout: 5))
    app.reveal(balance)
    balance.tap()
    for key in ["1", "2", "5", "0", "0"] where app.buttons[key].waitForExistence(timeout: 3) {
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
    let app = PreviewApp.launch("add-account")
    let card = app.textFields["add-account-card-ending"]
    XCTAssertTrue(TabBar.home(app).waitForExistence(timeout: 20), "the app did not open")
    XCTAssertTrue(app.scrollTo(card), "no card ending field")
    XCTAssertTrue(app.focus(card), "the card ending field never took the keyboard")
    card.typeText("4821")
    let bank = app.buttons["add-account-institution"]
    app.reveal(bank)
    bank.tap()
    settle(0.8)
    app.tapBack()
    settle()
    Evidence.capture("add-account-back-from-picker", in: self)
    PrimaryAction.assertReachable(app, "back from the bank picker")
  }
}
