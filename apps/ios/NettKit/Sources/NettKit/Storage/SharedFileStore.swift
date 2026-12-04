import Foundation

/// The App Group container the app, widgets and share extension share (docs/ios/ARCHITECTURE.md §6).
public enum AppGroup {
  /// The contract's value; the app reads the configured one from its entitlements/Info.plist.
  public static let identifier = "group.com.arnoandco.nett"

  /// The container, or nil when the entitlement is missing (a signing problem: never fall back to
  /// a private directory, the widget would never see the file).
  public static func containerURL(identifier: String = AppGroup.identifier) -> URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
  }
}

/// File names in the container. The format version is in the name: a new format is a new file,
/// so an old widget never misreads a new app's file.
public enum SharedFileName {
  public static let snapshot = "snapshot-v1.json"
  public static let pendingRoute = "pending-route.json"
}

/// One JSON file in a directory (the App Group container; tests pass a temporary directory).
///
/// - writes are atomic (a reader sees the old file or the new one, never half of one);
/// - a file that does not decode is deleted and read as nothing (a corrupt snapshot must not keep
///   a widget broken), while a file that cannot be read right now (protected data before first
///   unlock) is left alone;
/// - dates are ISO 8601 with milliseconds (sub-millisecond digits are dropped), readable by any
///   reader and precise enough for "Updated 2 minutes ago".
public struct SharedFileStore<Value: Codable & Sendable>: Sendable {
  public let fileURL: URL

  public init(directory: URL, fileName: String) {
    fileURL = directory.appendingPathComponent(fileName, isDirectory: false)
  }

  public func read() -> Value? {
    let data: Data
    do {
      data = try Data(contentsOf: fileURL)
    } catch {
      return nil  // missing, or not readable yet: nothing to show, nothing to delete
    }
    do {
      return try Self.decoder().decode(Value.self, from: data)
    } catch {
      try? FileManager.default.removeItem(at: fileURL)
      return nil
    }
  }

  public func write(_ value: Value) throws {
    let data = try Self.encoder().encode(value)
    try FileManager.default.createDirectory(
      at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    var options: Data.WritingOptions = [.atomic]
    #if os(iOS)
      // Widgets render on a locked phone after the first unlock.
      options.insert(.completeFileProtectionUntilFirstUserAuthentication)
    #endif
    try data.write(to: fileURL, options: options)
  }

  /// Deleting a file that is not there is not an error.
  public func delete() throws {
    do {
      try FileManager.default.removeItem(at: fileURL)
    } catch CocoaError.fileNoSuchFile {
      return
    }
  }

  static func encoder() -> JSONEncoder {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    encoder.dateEncodingStrategy = .custom { date, encoder in
      var container = encoder.singleValueContainer()
      try container.encode(date.formatted(Self.iso8601))
    }
    return encoder
  }

  static func decoder() -> JSONDecoder {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let container = try decoder.singleValueContainer()
      let text = try container.decode(String.self)
      if let date = try? Self.iso8601.parse(text) { return date }
      if let date = try? Date.ISO8601FormatStyle().parse(text) { return date }
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "not an ISO 8601 date")
    }
    return decoder
  }

  private static var iso8601: Date.ISO8601FormatStyle {
    Date.ISO8601FormatStyle(includingFractionalSeconds: true)
  }
}
