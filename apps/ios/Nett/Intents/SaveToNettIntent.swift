// Save to nett (docs/ios/ARCHITECTURE.md §5): the action the iOS 27 automation runs for every
// message. It filters on the phone (a one-time code or a personal text never leaves it), then sends
// a bank alert to ingest with this iPhone's device token. Write-only: it never shows ledger data.
import AppIntents
import NettKit

struct SaveToNettIntent: AppIntent {
  static let title: LocalizedStringResource = "Save to nett"
  static let description = IntentDescription(
    "Sends a bank text to nett. One-time codes and texts that are not bank alerts never leave this iPhone.")
  /// Runs without opening nett (the iOS 26 replacement for `openAppWhenRun = false`).
  static let supportedModes: IntentModes = .background

  @Parameter(title: "Message")
  var message: String

  @Parameter(title: "Sender")
  var sender: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Save \(\.$message) to nett") {
      \.$sender
    }
  }

  init() {}

  init(message: String, sender: String?) {
    self.message = message
    self.sender = sender
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    guard let runner = SaveToNettRunner.live() else {
      return .result(dialog: "nett is not set up on this iPhone. Nothing was sent.")
    }
    let outcome = await runner.run(message: message, sender: sender)
    return .result(dialog: IntentDialog(stringLiteral: outcome.message))
  }
}
