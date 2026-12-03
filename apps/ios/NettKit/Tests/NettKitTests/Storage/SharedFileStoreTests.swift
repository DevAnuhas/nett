import Foundation
import Testing

@testable import NettKit

@Suite("Storage: App Group files")
struct SharedFileStoreTests {
  /// A stand-in for the snapshot (the real `WidgetSnapshot` lives with the models).
  struct Sample: Codable, Sendable, Equatable {
    var version = 1
    var updatedAt: Date
    var label: String
    var count: Int?
  }

  /// A fresh directory per test, removed by the caller.
  func directory() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("nettkit-\(UUID().uuidString)", isDirectory: true)
  }

  @Test("file names carry their format version (§6)")
  func names() {
    #expect(SharedFileName.snapshot == "snapshot-v1.json")
    #expect(SharedFileName.pendingRoute == "pending-route.json")
    #expect(AppGroup.identifier == "group.com.arnoandco.nett")
  }

  @Test("writes then reads back the same value; dates keep their milliseconds")
  func roundTrip() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = SharedFileStore<Sample>(directory: dir, fileName: SharedFileName.snapshot)
    let value = Sample(updatedAt: Date(timeIntervalSince1970: 1_796_000_000.25), label: "Rs 1,200", count: nil)
    try store.write(value)
    #expect(store.read() == value)
    #expect(store.fileURL.lastPathComponent == "snapshot-v1.json")
    let odd = Date(timeIntervalSince1970: 1_796_000_000.123_456)
    try store.write(Sample(updatedAt: odd, label: "x"))
    let back = try #require(store.read()?.updatedAt)
    #expect(abs(back.timeIntervalSince(odd)) < 0.001)
  }

  @Test("the file is plain JSON with ISO 8601 dates, readable by any reader")
  func onDiskShape() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    try store.write(Sample(updatedAt: Date(timeIntervalSince1970: 1_796_000_000), label: "a", count: 3))
    let json = try #require(KitJSON.object(try Data(contentsOf: store.fileURL)))
    #expect(json["updatedAt"] as? String == "2026-11-30T00:53:20.000Z")
    #expect(json["version"] as? Int == 1)
  }

  @Test("dates written without fractions (by another writer) still read")
  func plainDates() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    try Data(#"{"version":1,"updatedAt":"2026-11-30T00:53:20Z","label":"a"}"#.utf8).write(to: store.fileURL)
    #expect(store.read()?.updatedAt == Date(timeIntervalSince1970: 1_796_000_000))
  }

  @Test("a missing file reads as nothing; deleting it twice is fine")
  func missing() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    #expect(store.read() == nil)
    try store.delete()
    try store.write(Sample(updatedAt: Date(), label: "a"))
    try store.delete()
    try store.delete()
    #expect(store.read() == nil)
  }

  @Test(
    "a corrupt file reads as nothing and is deleted",
    arguments: ["", "{", "null", "[]", #"{"version":1}"#, #"{"version":1,"updatedAt":"yesterday","label":"a"}"#])
  func corrupt(contents: String) throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    try Data(contents.utf8).write(to: store.fileURL)
    #expect(store.read() == nil)
    #expect(!FileManager.default.fileExists(atPath: store.fileURL.path))
  }

  @Test("a write replaces the whole file and leaves no temporary files behind")
  func atomicReplace() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    try store.write(Sample(updatedAt: Date(timeIntervalSince1970: 1), label: String(repeating: "long ", count: 200)))
    try store.write(Sample(updatedAt: Date(timeIntervalSince1970: 2), label: "short"))
    #expect(store.read()?.label == "short")
    #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path) == ["x.json"])
  }

  @Test("the directory is created when it does not exist yet")
  func createsDirectory() throws {
    let dir = directory().appendingPathComponent("nested", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: dir.deletingLastPathComponent()) }
    let store = SharedFileStore<Sample>(directory: dir, fileName: "x.json")
    try store.write(Sample(updatedAt: Date(), label: "a"))
    #expect(store.read()?.label == "a")
  }

  @Test("two stores in one directory keep separate files")
  func separateFiles() throws {
    let dir = directory()
    defer { try? FileManager.default.removeItem(at: dir) }
    let snapshot = SharedFileStore<Sample>(directory: dir, fileName: SharedFileName.snapshot)
    let route = SharedFileStore<[String: String]>(directory: dir, fileName: SharedFileName.pendingRoute)
    try snapshot.write(Sample(updatedAt: Date(), label: "a"))
    try route.write(["route": "cash-count"])
    try snapshot.delete()
    #expect(route.read() == ["route": "cash-count"])
  }
}
