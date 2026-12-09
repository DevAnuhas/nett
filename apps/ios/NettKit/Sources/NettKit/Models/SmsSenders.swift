// Bank SMS senders bound to accounts (`/v1/sms-senders`): texts from a bound
// sender are that account's, whatever the bank, so the phone can forward them too.

/// One sender bound to one of the person's accounts. `sender` is in the server's normalised form
/// (`+94771234567`, `COMBANK`): core's `normalizeSender`.
public struct SmsSender: Codable, Hashable, Sendable {
  public var sender: String
  public var accountId: String

  public init(sender: String, accountId: String) {
    self.sender = sender
    self.accountId = accountId
  }
}

/// `POST /v1/sms-senders`: bind `sender`, as the person typed it (the server normalises it), to
/// `accountId`.
public struct SmsSenderInput: Codable, Hashable, Sendable {
  public var sender: String
  public var accountId: String

  public init(sender: String, accountId: String) {
    self.sender = sender
    self.accountId = accountId
  }
}

/// `GET /v1/sms-senders`'s body.
struct SmsSenderList: Codable, Sendable {
  let senders: [SmsSender]
}
