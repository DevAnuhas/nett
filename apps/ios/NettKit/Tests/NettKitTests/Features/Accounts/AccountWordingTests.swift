import Foundation
import Testing
@testable import NettKit

@Suite("Accounts: verification lines on Account detail")
struct AccountWordingTests {
  private let today = LocalDate("2026-12-04")!

  private func verification(
    asOf: String? = "2026-12-01", pending: Int = 0, since: String? = nil, known: Bool = true
  ) -> AccountVerification {
    AccountVerification(
      verifiedAsOf: asOf, verifiedBalance: nil, pendingCount: pending, estimatedSince: since, balanceKnown: known)
  }

  @Test("verification lines: verified to the cent, estimated since, SMS-only movement")
  func verificationLines() {
    #expect(
      AccountWording.verificationLines(verification(asOf: "2026-11-28", pending: 3, since: "2026-11-30"), today: today)
        == ["Verified to the cent up to 28 Nov", "Estimated since 30 Nov: 3 payments not on a statement yet"])
    #expect(
      AccountWording.verificationLines(verification(pending: 1), today: today)
        == ["Verified to the cent up to 1 Dec", "1 payment not on a statement yet"])
    #expect(
      AccountWording.verificationLines(verification(asOf: nil, since: "2026-11-03", known: false), today: today)
        == ["No statement yet", "Known only from SMS: the figure is the movement since 3 Nov, not a balance."])
    #expect(
      AccountWording.verificationLines(verification(asOf: nil, known: false), today: today)
        == ["No statement yet", "Nothing tracked yet."])
  }
}
