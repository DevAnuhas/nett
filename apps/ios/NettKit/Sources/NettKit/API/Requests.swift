import Foundation

// Request bodies of docs/ios/ARCHITECTURE.md §4.2 that have no contracts.ts type.

/// `POST /v1/imports`: `{ fileName, mimeType?, contentBase64, accountId? }`.
public struct StatementUpload: Codable, Hashable, Sendable {
  /// Decoded size limit (as MCP's `import_statement`).
  public static let maxFileBytes = 5_250_000

  public var fileName: String
  /// Guessed from the extension by the server when absent.
  public var mimeType: String?
  public var contentBase64: String
  /// Hint when the file does not name the account clearly.
  public var accountId: String?

  public init(fileName: String, mimeType: String? = nil, contentBase64: String, accountId: String? = nil) {
    self.fileName = fileName
    self.mimeType = mimeType
    self.contentBase64 = contentBase64
    self.accountId = accountId
  }

  /// Encodes the file's bytes.
  public init(fileName: String, data: Data, mimeType: String? = nil, accountId: String? = nil) {
    self.init(fileName: fileName, mimeType: mimeType, contentBase64: data.base64EncodedString(), accountId: accountId)
  }

  /// The file's size in bytes, or nil when `contentBase64` is not valid base64.
  public var byteCount: Int? { Data(base64Encoded: contentBase64)?.count }

  /// False when the file is over `maxFileBytes` (check before sending; the server refuses it too).
  public var isWithinLimit: Bool { (byteCount ?? Int.max) <= Self.maxFileBytes }
}

/// `POST /v1/receipts`: `{ fileName?, mimeType, contentBase64, transactionId?, accountId?, extracted? }`.
public struct ReceiptUpload: Codable, Hashable, Sendable {
  /// What the owner typed about the receipt (nett never reads images itself).
  public struct Extracted: Codable, Hashable, Sendable {
    public struct Item: Codable, Hashable, Sendable {
      public var label: String
      public var amount: Money?

      public init(label: String, amount: Money? = nil) {
        self.label = label
        self.amount = amount
      }
    }

    public var merchant: String?
    public var date: String?
    public var total: Money?
    public var categoryId: String?
    public var items: [Item]?
    public var note: String?

    public init(
      merchant: String? = nil, date: String? = nil, total: Money? = nil, categoryId: String? = nil,
      items: [Item]? = nil, note: String? = nil
    ) {
      self.merchant = merchant
      self.date = date
      self.total = total
      self.categoryId = categoryId
      self.items = items
      self.note = note
    }
  }

  /// Decoded size limit; the app re-encodes photos to JPEG <= 2 MB first.
  public static let maxFileBytes = 5_250_000

  public var fileName: String?
  /// `image/jpeg`, `image/png` or `image/heic`.
  public var mimeType: String
  public var contentBase64: String
  /// Attach to this transaction instead of creating one.
  public var transactionId: String?
  /// The paying account, if known.
  public var accountId: String?
  public var extracted: Extracted?

  public init(
    fileName: String? = nil, mimeType: String, contentBase64: String, transactionId: String? = nil,
    accountId: String? = nil, extracted: Extracted? = nil
  ) {
    self.fileName = fileName
    self.mimeType = mimeType
    self.contentBase64 = contentBase64
    self.transactionId = transactionId
    self.accountId = accountId
    self.extracted = extracted
  }

  /// Encodes the image's bytes.
  public init(
    data: Data, mimeType: String, fileName: String? = nil, transactionId: String? = nil, accountId: String? = nil,
    extracted: Extracted? = nil
  ) {
    self.init(
      fileName: fileName, mimeType: mimeType, contentBase64: data.base64EncodedString(),
      transactionId: transactionId, accountId: accountId, extracted: extracted)
  }

  public var byteCount: Int? { Data(base64Encoded: contentBase64)?.count }
}

/// `POST /v1/devices`: `{ name }` (1-60 characters).
public struct CreateDeviceInput: Codable, Hashable, Sendable {
  public var name: String

  public init(name: String) { self.name = name }
}

/// `POST /v1/transactions/:id/void`: `{ reason }`.
public struct VoidTransactionInput: Codable, Hashable, Sendable {
  public var reason: String

  public init(reason: String) { self.reason = reason }
}

/// `POST /v1/transactions/:id/refile`: `{ categoryId }` (a rule is saved with it).
public struct RefileInput: Codable, Hashable, Sendable {
  public var categoryId: String

  public init(categoryId: String) { self.categoryId = categoryId }
}
