import NettKit
import SwiftUI

/// Why this build cannot sign in, named so the owner can fix it (docs/ios/SETUP.md, Part 0).
enum SetupProblem: Equatable {
  /// `NETT_SUPABASE_PUBLISHABLE_KEY` is empty: `Config/Secrets.xcconfig` is missing or blank.
  case missingPublishableKey
  /// An Info.plist key the xcconfigs fill is missing or not valid.
  case badKey(String)

  init(_ error: NettConfigError) {
    switch error {
    case .missing(let key), .invalid(let key): self = .badKey(key)
    }
  }

  var explanation: String {
    switch self {
    case .missingPublishableKey:
      "This build has no Supabase publishable key, so it cannot sign in. Put the key in apps/ios/Config/Secrets.xcconfig as NETT_SUPABASE_PUBLISHABLE_KEY (docs/ios/SETUP.md, Part 0), then build again."
    case .badKey(let key):
      "The Info.plist key \(key) is missing or not valid. It comes from apps/ios/Config/Identity.xcconfig and Base.xcconfig (docs/ios/SETUP.md, Part 0). Fix it there, then build again."
    }
  }
}

/// A plain screen instead of a sign-in that cannot work.
struct SetupNeededView: View {
  let problem: SetupProblem

  var body: some View {
    ContentUnavailableView {
      Label("Setup needed", systemImage: "wrench.and.screwdriver")
    } description: {
      Text(problem.explanation)
        .foregroundStyle(Color.palette.textMuted)
        .textSelection(.enabled)
    }
    .background(Color.palette.page)
  }
}

#Preview("Missing key") { SetupNeededView(problem: .missingPublishableKey) }
#Preview("Bad key, dark") {
  SetupNeededView(problem: .badKey("NettAppAPIURL")).preferredColorScheme(.dark)
}
#Preview("Large text") {
  SetupNeededView(problem: .missingPublishableKey).dynamicTypeSize(.accessibility3)
}
