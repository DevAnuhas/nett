import Foundation
import Testing
@testable import NettKit

extension APIError {
  /// The case without its message, to compare error kinds in mock tests.
  var mockCaseName: String {
    switch self {
    case .unauthorized: "unauthorized"
    case .notFound: "notFound"
    case .invalidInput: "invalidInput"
    case .permissionDenied: "permissionDenied"
    case .conflict: "conflict"
    case .aiUnavailable: "aiUnavailable"
    case .proposalRefused: "proposalRefused"
    case .unsupported: "unsupported"
    case .payloadTooLarge: "payloadTooLarge"
    case .rateLimited: "rateLimited"
    case .server: "server"
    case .serviceUnavailable: "serviceUnavailable"
    case .offline: "offline"
    case .decoding: "decoding"
    }
  }
}

enum MockCheck {
  /// Runs `body`, which must fail with an `APIError` of the case named `expected`.
  static func fails<T>(
    _ expected: String, sourceLocation: SourceLocation = #_sourceLocation, _ body: () async throws -> T
  ) async {
    do {
      _ = try await body()
      Issue.record("expected \(expected), got success", sourceLocation: sourceLocation)
    } catch let error as APIError {
      #expect(error.mockCaseName == expected, "\(error)", sourceLocation: sourceLocation)
    } catch {
      Issue.record("expected APIError.\(expected), got \(error)", sourceLocation: sourceLocation)
    }
  }

  /// Every transaction's lines add up to zero per currency (the ledger rule).
  static func balanced(_ details: [TransactionDetail]) -> Bool {
    details.allSatisfy { detail in
      Dictionary(grouping: detail.lines, by: \.amount.currency).values.allSatisfy { lines in
        lines.reduce(Int64(0)) { $0 + $1.amount.minor } == 0
      }
    }
  }

  /// Every transaction, page by page.
  static func allTransactions(_ api: MockNettAPI) async throws -> [TransactionDetail] {
    var details: [TransactionDetail] = []
    var cursor: String?
    repeat {
      let page = try await api.transactions(TransactionFilter(limit: 200, cursor: cursor))
      for item in page.items { details.append(try await api.transaction(id: item.id)) }
      cursor = page.nextCursor
    } while cursor != nil
    return details
  }
}
