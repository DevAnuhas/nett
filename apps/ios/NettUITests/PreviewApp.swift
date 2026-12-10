import XCTest

/// Debug builds open on synthetic, in-memory data with `--nett-tab-preview` (no account, no
/// network: the signed-in person's data is never touched), on a screen named by
/// `--nett-preview-open` (NettKit `PreviewRoute.names`).
@MainActor
enum PreviewApp {
  static func launch(_ screen: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["--nett-tab-preview"] + (screen.map { ["--nett-preview-open", $0] } ?? [])
    app.launch()
    return app
  }

  /// The preview opened on the Add account sheet with `digits` typed into its card ending, the
  /// number pad up. It waits on the form's own bank row, near its top, never on the tab bar: the
  /// sheet covers the bar, so the bar says nothing about whether the form is there (review of #117,
  /// 10 Dec 2026).
  static func addAccountWithCardEnding(_ digits: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIApplication {
    let app = launch("add-account")
    let card = app.textFields["add-account-card-ending"]
    XCTAssertTrue(
      app.buttons["add-account-institution"].waitForExistence(timeout: 20), "the Add account form did not open", file: file,
      line: line)
    XCTAssertTrue(app.scrollTo(card), "no card ending field", file: file, line: line)
    XCTAssertTrue(app.focus(card), "the card ending field never took the keyboard", file: file, line: line)
    card.typeText(digits)
    return app
  }
}

/// Polls `condition` until it holds or `timeout` passes (animations and transitions settle).
@MainActor
func eventually(_ timeout: TimeInterval = 5, _ condition: () -> Bool) -> Bool {
  let deadline = Date().addingTimeInterval(timeout)
  while Date() < deadline {
    if condition() { return true }
    Thread.sleep(forTimeInterval: 0.2)
  }
  return condition()
}

/// Lets a screen settle before it is captured: loading placeholders and transitions finish.
func settle(_ seconds: TimeInterval = 1.2) {
  Thread.sleep(forTimeInterval: seconds)
}

/// Screenshots for review. Each is attached to the result bundle, and written as
/// `<NETT_SCREENSHOT_DIR>/<NETT_SCREENSHOT_VARIANT>/<name>.png` when the job sets those
/// (`scripts/ci/ios-screens.sh`, which uploads the folder as an artifact).
@MainActor
enum Evidence {
  static func capture(_ name: String, in test: XCTestCase) {
    let shot = XCUIScreen.main.screenshot()
    let attachment = XCTAttachment(screenshot: shot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    test.add(attachment)
    let environment = ProcessInfo.processInfo.environment
    guard let directory = environment["NETT_SCREENSHOT_DIR"], !directory.isEmpty else { return }
    let folder = URL(fileURLWithPath: directory, isDirectory: true)
      .appendingPathComponent(environment["NETT_SCREENSHOT_VARIANT"] ?? "local", isDirectory: true)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try shot.pngRepresentation.write(to: folder.appendingPathComponent("\(name).png"))
    } catch {
      XCTFail("Could not save the screenshot \(name): \(error)")
    }
  }
}

/// The floating tab bar (the system tab bar in the app's `MainTabBar`).
@MainActor
enum TabBar {
  /// How far above the screen's bottom edge the Home item may end: the bar rests 24 pt up on a
  /// phone with a Home indicator, and its items sit inside its glass. The mid-screen bug was
  /// hundreds of points.
  static let maxGap: CGFloat = 60

  static func home(_ app: XCUIApplication) -> XCUIElement { app.buttons["nett-tab-home"] }

  static func gap(_ app: XCUIApplication) -> CGFloat {
    app.windows.firstMatch.frame.maxY - home(app).frame.maxY
  }

  /// Fails if the bar shows above a keyboard: it stays at the bottom, under the keyboard, or hidden.
  static func assertNotAboveKeyboard(_ app: XCUIApplication, _ path: String, file: StaticString = #filePath, line: UInt = #line) {
    let keyboard = app.keyboards.firstMatch
    guard keyboard.exists else { return }
    let item = home(app)
    let covered = !item.exists || item.frame.minY >= keyboard.frame.minY - 1
    XCTAssertTrue(covered, "\(path): the tab bar's Home item (\(item.frame)) shows above the keyboard (\(keyboard.frame))", file: file, line: line)
  }

  /// Fails unless the bar is back at the bottom of the screen and can be tapped.
  static func assertAtBottom(_ app: XCUIApplication, _ path: String, file: StaticString = #filePath, line: UInt = #line) {
    let item = home(app)
    XCTAssertTrue(item.waitForExistence(timeout: 10), "\(path): no tab bar", file: file, line: line)
    let resting = eventually(6) { item.isHittable && gap(app) >= 0 && gap(app) < maxGap }
    XCTAssertTrue(
      resting, "\(path): the tab bar's Home item ends \(gap(app)) pt above the screen's bottom (at most \(maxGap))",
      file: file, line: line)
  }
}

/// A form's primary action (`nett-primary-action`): always above the keyboard and its Done bar.
@MainActor
enum PrimaryAction {
  static func button(_ app: XCUIApplication) -> XCUIElement { app.buttons["nett-primary-action"] }

  /// The top of whatever covers the bottom of the screen: the keyboard, and the bar of Next or
  /// Done above it. Nil when no keyboard is up.
  static func keyboardTop(_ app: XCUIApplication) -> CGFloat? {
    let keyboard = app.keyboards.firstMatch
    guard keyboard.exists, !keyboard.frame.isEmpty else { return nil }
    let bar = ["keyboard-next", "keyboard-done"].map { app.buttons[$0] }.filter(\.exists).map(\.frame.minY)
    return ([keyboard.frame.minY] + bar).min()
  }

  static func assertReachable(_ app: XCUIApplication, _ path: String, file: StaticString = #filePath, line: UInt = #line) {
    let primary = button(app)
    XCTAssertTrue(primary.waitForExistence(timeout: 10), "\(path): no primary action", file: file, line: line)
    let reachable = eventually(6) {
      guard primary.isHittable else { return false }
      guard let top = keyboardTop(app) else { return true }
      return primary.frame.maxY <= top + 1
    }
    XCTAssertTrue(
      reachable,
      "\(path): the primary action ends at \(primary.frame.maxY), under the keyboard's top \(keyboardTop(app).map { "\($0)" } ?? "none")",
      file: file, line: line)
  }
}

extension XCUIElement {
  /// Whether typing goes to this element: the check `typeText` makes before it types. Read by key
  /// from the element's snapshot because XCTest has no public property for it on iOS (`hasFocus` is
  /// tvOS only), and this is the attribute `typeText` itself refuses on. If a later Xcode drops the
  /// key, this reads false and every `focus` fails loudly, never passes by mistake.
  var hasKeyboardFocus: Bool {
    (value(forKey: "hasKeyboardFocus") as? Bool) ?? false
  }
}

extension XCUIApplication {
  /// Back from the pushed screen on top: the system's back button (UIKit names it "BackButton"),
  /// else the navigation bar's first button, else the edge swipe a person would use.
  func tapBack() {
    let system = buttons["BackButton"]
    if system.exists {
      system.tap()
    } else if navigationBars.buttons.count > 0 {
      navigationBars.buttons.element(boundBy: 0).tap()
    } else {
      swipeBackFromEdge()
    }
  }

  /// The interactive pop: a drag from the leading edge.
  func swipeBackFromEdge() {
    let window = windows.firstMatch
    window.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
      .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
  }

  /// Which way a row lies from what the screen shows.
  enum Toward { case below, above }

  /// Scrolls until `element` exists (a Form or List builds only the rows on screen: at the
  /// largest text on a small phone a field starts off-screen), then until it can be tapped. The
  /// caller says where the row lies, so no swipes go the wrong way first (about 25 s on the small
  /// phone); a row above is gone from the hierarchy as a row below is (10 Dec 2026: Add account's
  /// Bank row, above the card ending field).
  @discardableResult
  func scrollTo(_ element: XCUIElement, toward: Toward = .below, swipes: Int = 8) -> Bool {
    var left = swipes
    while !element.waitForExistence(timeout: 2), left > 0 {
      switch toward {
      case .below: swipeUp()
      case .above: swipeDown()
      }
      left -= 1
    }
    reveal(element)
    return element.exists
  }

  /// Taps a text field until it holds the keyboard focus, so typing reaches it. A keyboard on screen
  /// is not enough: a tap that lands while a sheet is still settling can raise the keyboard and
  /// lose the focus as the sheet finishes (9 Dec 2026: the keyboard was up, the field had no focus,
  /// and typing failed).
  ///
  /// First the field is lifted clear of whatever covers the screen's bottom (`lift`): at the largest
  /// text the form's button covered the bottom of a field, and the tap pressed the button instead.
  /// The tap goes to the field's middle, where a person's tap and VoiceOver's activation land.
  @discardableResult
  func focus(_ field: XCUIElement, attempts: Int = 3) -> Bool {
    lift(field)
    for _ in 0..<attempts {
      field.tap()
      if eventually(3, { self.keyboards.firstMatch.exists && field.hasKeyboardFocus }) { return true }
    }
    return false
  }

  /// Drags the content up in the screen's upper part until part of `element` shows between the
  /// navigation bar and whatever covers the screen's bottom (`coveredFrom`), then taps that part. On
  /// a small phone at the largest text the number pad, its bar and the form's button leave the form
  /// about 190 pt at the top (10 Dec 2026): a swipe from the middle of the screen lands on the button and scrolls nothing, and a
  /// plain `tap()` on a row the button covers would press the button. Upward only: dragging down at
  /// the top of a sheet dismisses it.
  func tapWhereVisible(_ element: XCUIElement, drags: Int = 20) -> Bool {
    for _ in 0...drags {
      if element.exists, let point = visiblePoint(of: element) {
        point.tap()
        return true
      }
      dragContentUp()
    }
    return false
  }

  /// Taps the visible label of `field`'s row (`LabeledFieldRow`), which VoiceOver never reads and so
  /// cannot be found by name. The row's cell tells where it is: when the field starts well below the
  /// cell's top, the label is above it (stacked, at accessibility sizes); else the label is on the
  /// field's line, at the row's leading edge (a prefix such as "Rs" sits beside the field, never
  /// there). Returns false when no cell holds the field.
  @discardableResult
  func tapLabel(of field: XCUIElement) -> Bool {
    let middle = CGPoint(x: field.frame.midX, y: field.frame.midY)
    guard let cell = cells.allElementsBoundByIndex.first(where: { $0.frame.contains(middle) }) else { return false }
    let above = field.frame.minY - cell.frame.minY
    let y = above > 30 ? cell.frame.minY + above / 2 : field.frame.midY
    coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: cell.frame.minX + 24, dy: y)).tap()
    return true
  }

  /// Drags the content up until `element`'s bottom is clear of whatever covers the screen's bottom
  /// (`coveredFrom`), at most `drags` times. Upward only, as `tapWhereVisible`.
  func lift(_ element: XCUIElement, drags: Int = 6) {
    var left = drags
    while element.exists, element.frame.maxY > coveredFrom() - 4, left > 0 {
      dragContentUp()
      left -= 1
    }
  }

  /// The top of whatever covers the bottom of the screen: a form's primary button, the keyboard and
  /// its Next or Done bar, and the floating tab bar. The screen's bottom when nothing does.
  func coveredFrom() -> CGFloat {
    var tops = [frame.maxY]
    let primary = PrimaryAction.button(self)
    if primary.exists, !primary.frame.isEmpty { tops.append(primary.frame.minY) }
    if let keyboard = PrimaryAction.keyboardTop(self) { tops.append(keyboard) }
    let tabBar = buttons["nett-tab-home"]
    if tabBar.exists, !tabBar.frame.isEmpty { tops.append(tabBar.frame.minY) }
    return tops.min() ?? frame.maxY
  }

  /// One drag of the content upward, starting just under the navigation bars: never covered (by a
  /// keyboard, its bar, a form's button or the tab bar), and above a field lower down that has the
  /// keyboard, where a drag selects text instead of scrolling (10 Dec 2026: on the small phone at
  /// the largest text the focused field filled the visible form, "Select" appeared and nothing
  /// scrolled). The finger carries on past the bars, as a person's would.
  private func dragContentUp() {
    let top = barsBottom()
    let origin = coordinate(withNormalizedOffset: .zero)
    origin.withOffset(CGVector(dx: frame.midX, dy: top + 24))
      .press(forDuration: 0.05, thenDragTo: origin.withOffset(CGVector(dx: frame.midX, dy: max(frame.minY + 2, top - 96))))
  }

  /// The bottom of the navigation bars at the top of the screen: where the content starts.
  private func barsBottom() -> CGFloat {
    navigationBars.allElementsBoundByIndex.map(\.frame.maxY).filter { $0 < frame.midY }.max() ?? frame.minY
  }

  /// The middle of the part of `element` that shows below the navigation bars and above whatever
  /// covers the screen's bottom, when at least a fingertip of it shows.
  private func visiblePoint(of element: XCUIElement) -> XCUICoordinate? {
    let top = barsBottom()
    let bottom = coveredFrom()
    let shownTop = max(element.frame.minY, top)
    let shownBottom = min(element.frame.maxY, bottom)
    guard shownBottom - shownTop >= 24 else { return nil }
    return coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: element.frame.midX, dy: (shownTop + shownBottom) / 2))
  }

  /// Scrolls until `element` can be tapped (at most `swipes` times), toward it: up when it is below
  /// the middle of the screen, down when above.
  func reveal(_ element: XCUIElement, swipes: Int = 4) {
    var left = swipes
    while element.exists, !element.isHittable, left > 0 {
      if element.frame.midY > frame.midY { swipeUp() } else { swipeDown() }
      left -= 1
    }
  }
}
