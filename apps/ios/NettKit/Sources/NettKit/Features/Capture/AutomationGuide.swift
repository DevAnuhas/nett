import Foundation

/// Which drawing goes beside a guide line (the app draws them in SwiftUI; the web's
/// automation-sketch.tsx draws the same screens).
public enum AutomationSketch: String, Sendable, CaseIterable {
  // iOS 27: the shortcut carries its Message trigger, which arrives switched off.
  case library, trigger, switches, locked, back
  // iOS 26: a Message automation made in the Automation tab.
  case automation, message, immediately, action
}

public struct AutomationGuideStep: Identifiable, Sendable, Equatable {
  public let sketch: AutomationSketch
  /// Markdown: the names of buttons and switches in bold, as the web's guide writes them.
  public let text: String
  public var id: AutomationSketch { sketch }
}

/// The in-app guide to turning on the automation (§5). The iOS 27 lines are the main thread's
/// verified Shortcut v4 steps (docs/shortcut.md "The trigger (iOS 27)", message-automation.tsx);
/// the iOS 26 lines adapt the web's to the Save to nett action: PROPOSED.
public enum AutomationGuide {
  public static let iOS27: [AutomationGuideStep] = [
    .init(sketch: .library, text: "Open **Shortcuts**, tap **Library**, then **Nett**."),
    .init(
      sketch: .trigger,
      text:
        "Tap **Edit**, then the small **›** at the end of the first line, “When I receive a message where” (not the ×)."
    ),
    .init(sketch: .switches, text: "Turn **Automation** on and **Confirm Before Run** off."),
    .init(
      sketch: .locked,
      text:
        "So it runs while your iPhone is locked: tap **ⓘ**, then **Privacy**, and turn on **Allow Running When Locked**."
    ),
    .init(sketch: .back, text: "Tap back."),
  ]

  public static let iOS26: [AutomationGuideStep] = [
    .init(sketch: .automation, text: "In **Shortcuts**, open **Automation** and tap **+**."),
    .init(sketch: .message, text: "Choose **Message**, and type one space in **Message Contains**."),
    .init(sketch: .immediately, text: "Pick **Run Immediately**, then tap **Next**."),
    .init(
      sketch: .action,
      text:
        "Choose **New Blank Automation**, add **Save to Nett**, and set **Message** to **Shortcut Input** › **Content** and **Sender** to **Shortcut Input** › **Sender**."
    ),
  ]

  /// Step 1: the prebuilt automation shortcut, signed by the owner and served by the web
  /// (`apps/ios/Shortcut/nett-automation.unsigned.shortcut`, signed copy at this path: an owner
  /// step, see apps/ios/Shortcut/README.md).
  public static func shortcutURL(webURL: URL) -> URL {
    webURL.appending(path: "shortcuts/nett-app-automation.shortcut")
  }

  public static let addShortcut =
    "Add the Nett automation to Shortcuts. Its first line is the trigger, “When I receive a message where Message contains ‘ ’”, and its one step is **Save to Nett**."

  /// Two automations would send every alert twice (ingest drops the duplicate, but the phone
  /// still sends both): the web's Shortcut must go. No version numbers in anything the app says
  /// about the Shortcut (owner, D6).
  public static let duplicateWarning =
    "Already using the Nett Shortcut from the web? Turn its automation off, or every alert is sent twice."

  public static let filterNote =
    "Save to Nett stops on one-time codes and only sends texts that look like a bank alert. Nett keeps only real alerts and never stores anything else."
}
