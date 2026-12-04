import Foundation

/// The app's configuration, read from the target's Info.plist keys (docs/ios/ARCHITECTURE.md §1),
/// which the xcconfigs fill. Nothing secret lives here: the publishable key is public by design.
public struct NettConfig: Sendable, Equatable {
  public var supabaseURL: URL
  /// Empty until the owner adds it (`Config/Secrets.xcconfig`); sign-in cannot work without it.
  public var publishableKey: String
  public var appAPIURL: URL
  public var ingestURL: URL
  public var webURL: URL
  public var emailSignInMode: EmailSignInMode
  /// The email's sign-in link the app opens (hosts, path, type), from `Config/Identity.xcconfig`.
  public var signInLink: SignInLink
  public var appGroup: String
  /// Nil when the team prefix did not resolve (the keychain then uses the app's default group).
  public var keychainGroup: String?
  public var urlScheme: String
  /// `ios/<version> (<build>)`, sent as `X-Nett-Client` on every app API call.
  public var client: String

  /// False while the publishable key is missing: the app says so instead of failing to sign in.
  public var isComplete: Bool { !publishableKey.isEmpty }

  public init(
    supabaseURL: URL, publishableKey: String, appAPIURL: URL, ingestURL: URL, webURL: URL,
    emailSignInMode: EmailSignInMode, signInLink: SignInLink, appGroup: String, keychainGroup: String?, urlScheme: String,
    client: String
  ) {
    self.supabaseURL = supabaseURL
    self.publishableKey = publishableKey
    self.appAPIURL = appAPIURL
    self.ingestURL = ingestURL
    self.webURL = webURL
    self.emailSignInMode = emailSignInMode
    self.signInLink = signInLink
    self.appGroup = appGroup
    self.keychainGroup = keychainGroup
    self.urlScheme = urlScheme
    self.client = client
  }

  /// Parses the Info.plist dictionary. Every key is required except the publishable key, which may
  /// be empty; unresolved build variables (`$(…)`) count as missing.
  public init(info: [String: Any]) throws(NettConfigError) {
    func string(_ key: String) throws(NettConfigError) -> String {
      guard let raw = info[key] as? String else { throw .missing(key) }
      let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !value.isEmpty, !value.contains("$(") else { throw .missing(key) }
      return value
    }
    func url(_ key: String) throws(NettConfigError) -> URL {
      let value = try string(key)
      guard let url = URL(string: value), let scheme = url.scheme?.lowercased(),
        scheme == "https" || scheme == "http", url.host() != nil
      else { throw .invalid(key) }
      return url
    }
    let key = (info["NettSupabasePublishableKey"] as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let modeValue = try string("NettEmailSignInMode")
    guard let mode = EmailSignInMode(rawValue: modeValue) else { throw .invalid("NettEmailSignInMode") }
    // Hosts are space-separated (one xcconfig value); recovery, invite and email-change types are
    // never a sign-in type, so they cannot be configured as one.
    let hosts = try string("NettSignInLinkHosts").split(whereSeparator: \.isWhitespace).map { $0.lowercased() }
    guard !hosts.isEmpty, hosts.allSatisfy(HostName.isValid) else { throw .invalid("NettSignInLinkHosts") }
    let path = try string("NettSignInLinkPath")
    guard SignInLink.isPath(path) else { throw .invalid("NettSignInLinkPath") }
    guard let type = EmailLinkType(rawValue: try string("NettSignInLinkType")) else {
      throw .invalid("NettSignInLinkType")
    }
    // `app`: the template's mark on a link asked for in the app (§3.2).
    let via = try string("NettSignInLinkVia")
    guard let link = SignInLink(hosts: hosts, path: path, type: type, via: via) else {
      throw .invalid("NettSignInLinkVia")
    }
    let group = (info["NettKeychainGroup"] as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
    let version = (info["CFBundleShortVersionString"] as? String) ?? "0"
    let build = (info["CFBundleVersion"] as? String) ?? "0"
    self.init(
      supabaseURL: try url("NettSupabaseURL"),
      publishableKey: key.contains("$(") ? "" : key,
      appAPIURL: try url("NettAppAPIURL"),
      ingestURL: try url("NettIngestURL"),
      webURL: try url("NettWebURL"),
      emailSignInMode: mode,
      signInLink: link,
      appGroup: try string("NettAppGroup"),
      // "FMS4W53T57.com…" when signed; ".com…" or "$(…)" when the team prefix is missing.
      keychainGroup: group.isEmpty || group.hasPrefix(".") || group.contains("$(") ? nil : group,
      urlScheme: try string("NettURLScheme"),
      client: "ios/\(version) (\(build))"
    )
  }

  /// The running target's configuration.
  public static func fromBundle(_ bundle: Bundle = .main) throws(NettConfigError) -> NettConfig {
    try NettConfig(info: bundle.infoDictionary ?? [:])
  }

  /// Values for previews and tests (the production URLs, no key: nothing can reach the network).
  /// The live app reads every one of them from Info.plist.
  public static let preview = NettConfig(
    supabaseURL: URL(string: "https://qvyiwmqswyertmqhqugc.supabase.co")!,
    publishableKey: "",
    appAPIURL: URL(string: "https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/app")!,
    ingestURL: URL(string: "https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/ingest")!,
    webURL: URL(string: "https://nett-ledger.vercel.app")!,
    emailSignInMode: .code,
    signInLink: SignInLink(
      hosts: ["nettledger.com", "nett-ledger.vercel.app"], path: "/auth/confirm", type: .email, via: "app")!,
    appGroup: AppGroup.identifier,
    keychainGroup: nil,
    urlScheme: "nett",
    client: "ios/preview"
  )
}

public enum NettConfigError: Error, Equatable, Sendable {
  case missing(String)
  case invalid(String)
}
