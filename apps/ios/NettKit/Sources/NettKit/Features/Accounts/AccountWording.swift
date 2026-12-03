import Foundation

/// What Account detail says about how far a place is verified, beyond Home's chips
/// (`HomeAccounts.chips`): the web's verification wording as full lines. Pure.
public enum AccountWording {
  /// One line each: "Verified to the cent up to 28 Nov" (or "No statement yet"), then either the
  /// estimated part ("Estimated since 30 Nov: 3 payments not on a statement yet") or, for a place
  /// known only from SMS, that its figure is movement, not a balance.
  public static func verificationLines(_ verification: AccountVerification, today: LocalDate) -> [String] {
    var lines: [String] = []
    if let asOf = verification.verifiedAsOf {
      lines.append("Verified to the cent up to \(DayText.shortDate(asOf, today: today))")
    } else {
      lines.append("No statement yet")
    }
    guard verification.balanceKnown else {
      if let since = verification.estimatedSince {
        lines.append("Known only from SMS: the figure is the movement since \(DayText.shortDate(since, today: today)), not a balance.")
      } else {
        lines.append("Nothing tracked yet.")
      }
      return lines
    }
    if verification.pendingCount > 0 {
      let payments = PlacesFormat.count(verification.pendingCount, "payment", "payments")
      if let since = verification.estimatedSince {
        lines.append("Estimated since \(DayText.shortDate(since, today: today)): \(payments) not on a statement yet")
      } else {
        lines.append("\(payments) not on a statement yet")
      }
    }
    return lines
  }
}
