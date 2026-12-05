import Foundation

// Delete account (docs/ios/API.md "Delete account"): the app API's GET /v1/account/deletion and
// POST /v1/account/delete, over the web's own deletion (packages/app-api/src/account.ts).

/// `GET /v1/account/deletion`: what deleting the account removes, in the web's words.
public struct AccountDeletionView: Codable, Hashable, Sendable {
  /// What goes, in the web's order (deleted and kept by Start over alike: everything).
  public var deletes: [String]
  /// What to type to confirm ("delete my account").
  public var phrase: String
  /// The demo cannot be deleted.
  public var isDemo: Bool

  public init(deletes: [String], phrase: String, isDemo: Bool) {
    self.deletes = deletes
    self.phrase = phrase
    self.isDemo = isDemo
  }
}

/// `POST /v1/account/delete`: what was typed. The server checks it with the web's rule.
public struct DeleteAccountInput: Codable, Hashable, Sendable {
  public var confirmation: String

  public init(confirmation: String) {
    self.confirmation = confirmation
  }
}

/// Where a deletion stopped partway. The account and its ledger are still there either way.
public enum DeleteAccountStop: String, Codable, Hashable, Sendable {
  /// Storage failed: some files may be gone already.
  case files
  /// Auth refused, or did not answer and the account is still there: the files are gone.
  case account
}

/// What the server says about a deletion that did not finish: the web's heading and sentences
/// (`packages/server/src/account-deletion-words.ts`), shown as they come.
public struct DeleteAccountWords: Codable, Hashable, Sendable {
  public var title: String
  public var message: String

  public init(title: String, message: String) {
    self.title = title
    self.message = message
  }
}

/// `POST /v1/account/delete`, once the deletion got past its first step (a refusal before that is
/// an error and changed nothing). Every case but `deleted` is fixed by trying again, and carries
/// the server's words for it.
public enum DeleteAccountAnswer: Hashable, Sendable {
  /// The account is gone. `filesLeft`: the sweep after it failed, so a file that was still
  /// uploading may be left in storage (the web's "files left" page).
  case deleted(filesLeft: Bool)
  case stopped(at: DeleteAccountStop, words: DeleteAccountWords)
  /// Auth was asked and its answer was lost; whether the account is gone could not be checked.
  case unconfirmed(words: DeleteAccountWords)
}

extension DeleteAccountAnswer: Codable {
  private enum CodingKeys: String, CodingKey {
    case status, filesLeft, stoppedAt, title, message
  }

  /// A status this build does not know is a decoding error: the app then says it could not
  /// confirm what happened, which is true, and never guesses.
  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let status = try container.decode(String.self, forKey: .status)
    func words() throws -> DeleteAccountWords {
      DeleteAccountWords(
        title: try container.decode(String.self, forKey: .title),
        message: try container.decode(String.self, forKey: .message))
    }
    switch status {
    case "deleted": self = .deleted(filesLeft: try container.decode(Bool.self, forKey: .filesLeft))
    case "stopped":
      self = .stopped(at: try container.decode(DeleteAccountStop.self, forKey: .stoppedAt), words: try words())
    case "unconfirmed": self = .unconfirmed(words: try words())
    default:
      throw DecodingError.dataCorruptedError(
        forKey: .status, in: container, debugDescription: "Unknown deletion status \(status)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .deleted(let filesLeft):
      try container.encode("deleted", forKey: .status)
      try container.encode(filesLeft, forKey: .filesLeft)
    case .stopped(let step, let words):
      try container.encode("stopped", forKey: .status)
      try container.encode(step, forKey: .stoppedAt)
      try container.encode(words.title, forKey: .title)
      try container.encode(words.message, forKey: .message)
    case .unconfirmed(let words):
      try container.encode("unconfirmed", forKey: .status)
      try container.encode(words.title, forKey: .title)
      try container.encode(words.message, forKey: .message)
    }
  }
}

/// `POST /v1/account/delete` got nothing it can read as a refusal or an answer: a 5xx (with the
/// API's envelope or without: a gateway's 502, 503 or 504, the platform's 546 when it cuts the
/// worker), no answer at all, or one this build cannot read. The deletion may not have started, or
/// may have gone partway or all the way, so the app says it couldn't confirm and offers Try again
/// (docs/ios/API.md "Delete account"), never another call's words such as "your data is safe".
public struct DeleteAccountUnconfirmed: Error, Equatable, Sendable {
  /// What the client saw, for diagnostics only.
  public let cause: APIError

  public init(cause: APIError) {
    self.cause = cause
  }

  /// The failures that may have come after the deletion began: everything but a 4xx refusal.
  public static func covers(_ error: APIError) -> Bool {
    switch error {
    case .server, .serviceUnavailable, .offline, .decoding: true
    case .unauthorized, .notFound, .invalidInput, .permissionDenied, .conflict, .unsupported, .payloadTooLarge,
      .rateLimited, .aiUnavailable, .proposalRefused:
      false
    }
  }
}
