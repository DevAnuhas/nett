import Foundation
import Testing

@testable import NettKit

@Suite("Shell: Home Screen quick actions")
struct QuickActionTests {
  let bundle = "com.arnoandco.nett"

  @Test("this app's two types parse, and each goes where the owner asked")
  func parse() {
    #expect(QuickAction(type: "com.arnoandco.nett.add-spend", bundleIdentifier: bundle) == .addSpend)
    #expect(QuickAction(type: "com.arnoandco.nett.count-cash", bundleIdentifier: bundle) == .countCash)
    #expect(QuickAction.addSpend.link == .addSpend, "Add, straight on the Spend form")
    #expect(QuickAction.countCash.link == .cashCount, "the cash count, as the widget's button opens it")
  }

  @Test(
    "anything else is not a quick action",
    arguments: [
      "", "add-spend", "count-cash", ".add-spend", "com.arnoandco.nett", "com.arnoandco.nett.",
      "com.arnoandco.nett.Add-Spend", "com.arnoandco.nett.add-spend ", " com.arnoandco.nett.add-spend",
      "com.arnoandco.nett.add-spend.again", "com.arnoandco.nett.add_spend", "com.arnoandco.nettx.add-spend",
      "com.arnoandco.nett.widgets.count-cash", "com.other.app.add-spend", "COM.ARNOANDCO.NETT.add-spend",
    ])
  func refuse(type: String) {
    #expect(QuickAction(type: type, bundleIdentifier: bundle) == nil)
  }

  @Test("an empty bundle id matches nothing")
  func emptyBundle() {
    #expect(QuickAction(type: ".add-spend", bundleIdentifier: "") == nil)
    #expect(QuickAction(type: "add-spend", bundleIdentifier: "") == nil)
  }

  @Test("each type round-trips through the bundle id", arguments: QuickAction.allCases)
  func roundTrip(action: QuickAction) {
    #expect(QuickAction(type: action.type(bundleIdentifier: bundle), bundleIdentifier: bundle) == action)
  }

  @Test("Add a spend is for the quick action only: no URL or path opens it")
  func noURL() {
    #expect(DeepLink(url: URL(string: "nett://open/add-spend")!) == nil)
    #expect(DeepLink(inAppPath: "/add-spend") == nil)
    #expect(DeepLink(pendingRoute: "add-spend") == nil)
  }

  @Test("Info.plist offers exactly these, in order, with the owner's titles and SF Symbols")
  func infoPlist() throws {
    let info = try AppBundleFiles.infoPlist("Nett-Info.plist")
    let items = try #require(info["UIApplicationShortcutItems"] as? [[String: Any]])
    #expect(
      items.map { $0["UIApplicationShortcutItemType"] as? String }
        == QuickAction.allCases.map { $0.type(bundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)") })
    #expect(items.map { $0["UIApplicationShortcutItemTitle"] as? String } == ["Add a spend", "Count cash"])
    #expect(
      items.map { $0["UIApplicationShortcutItemIconSymbolName"] as? String } == ["arrow.up.right.circle", "banknote"],
      "the Add sheet's symbols for Spend and Count cash")
    #expect(items.allSatisfy { $0["UIApplicationShortcutItemIconType"] == nil && $0["UIApplicationShortcutItemSubtitle"] == nil })
  }
}

@Suite("Shell: when a link can open")
struct LinkGateTests {
  @Test("on the tabs, unlocked, with the splash gone")
  func opens() {
    #expect(LinkGate.canOpen(phase: .ready, isLocked: false, isSplashShowing: false))
  }

  @Test(
    "signed out, in setup or still starting: kept for later",
    arguments: [AppGateModel.Phase.starting, .signedOut, .loading, .onboarding])
  func notOnTheTabs(phase: AppGateModel.Phase) {
    #expect(!LinkGate.canOpen(phase: phase, isLocked: false, isSplashShowing: false))
  }

  @Test("locked, or under the splash: kept for later")
  func lockedOrSplash() {
    #expect(!LinkGate.canOpen(phase: .ready, isLocked: true, isSplashShowing: false))
    #expect(!LinkGate.canOpen(phase: .ready, isLocked: false, isSplashShowing: true))
    #expect(!LinkGate.canOpen(phase: .ready, isLocked: true, isSplashShowing: true))
  }
}
