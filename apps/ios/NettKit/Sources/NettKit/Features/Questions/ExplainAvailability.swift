import Foundation

/// Whether Something else can work it out from the person's words now (docs/ai.md §8, §9), from what
/// the app knows: their switch, the server's verdict on their consent (`aiConsented`), whether this
/// build has the current disclosure, and the demo. Nett's own switch and the spend cap are the
/// server's to say: an `ai_unavailable` answer, as before. With no AI fields from the server yet,
/// the server decides. Draft words for the owner (docs/ios/DECISIONS-FOR-OWNER.md).
public enum ExplainAvailability: Equatable, Sendable {
  case available
  /// Their consent doesn't count yet, and this build can show the disclosure: "Read and agree".
  case needsAgreement
  /// Their consent doesn't count, and this build's disclosure isn't the current one.
  case needsUpdate
  /// Their own switch is off.
  case switchedOff
  /// The demo workspace never runs AI.
  case demo

  public static func of(_ profile: ProfileView?) -> ExplainAvailability {
    if profile?.isDemo == true { return .demo }
    guard let fields = profile?.aiFields else { return .available }
    if !fields.aiEnabled { return .switchedOff }
    if !fields.aiConsented {
      return AIDisclosure.current.permitsAgreement(with: fields.aiDisclosureVersion) ? .needsAgreement : .needsUpdate
    }
    return .available
  }

  public static let needsAgreementMessage = "Nett needs your OK before it uses AI to work this out."
  public static let switchedOffMessage =
    "AI is off, so Nett can’t work this out from your words. Turn it on in Settings › AI, or choose an answer below."
  public static let demoMessage = "AI is off in the demo. Choose an answer below."

  /// Why the words box isn't offered, in words; nil when it is.
  @MainActor public var message: String? {
    switch self {
    case .available: nil
    case .needsAgreement: Self.needsAgreementMessage
    case .needsUpdate: AISettingsModel.updateNeeded
    case .switchedOff: Self.switchedOffMessage
    case .demo: Self.demoMessage
    }
  }

  /// "Read and agree" is offered (only when the reason is consent and this build can show it).
  public var offersAgreement: Bool { self == .needsAgreement }

  /// The section's heading when the words box isn't offered ("Tell Nett what happened" would ask
  /// for words it can't take).
  public static let unavailableHeading = "Working it out from your words"

  /// A remembered split that changed, said where there's no words box to write in.
  public static let rememberedMovedOnNoWords = "This changed since Nett remembered it. Choose an answer below."

  /// The notice as shown: a remembered split's "write what happened" becomes "choose an answer"
  /// when there's no box to write in.
  @MainActor public func shownNotice(_ notice: String?) -> String? {
    guard self != .available, notice == ExplainModel.rememberedMovedOn else { return notice }
    return Self.rememberedMovedOnNoWords
  }
}
