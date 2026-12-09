import Foundation
import Testing
@testable import NettKit

/// `securityDroppedCount` came with #122: a linked sender's security messages from each phone that
/// Nett dropped, never stored. A server from before it still decodes, as 0.
@Suite("Models: a capture device's dropped security messages")
struct CaptureDeviceHealthTests {
  /// One device as `GET /v1/capture` sends it (synthetic), with `extra` members appended.
  private static func device(_ extra: String) -> Data {
    Data(
      """
      {"id": "d1", "name": "Sample iPhone", "status": "received", "lastCaptureAt": null,
       "lastTestAt": null, "unrecognisedCount": 2\(extra)}
      """.utf8)
  }

  @Test("the count is read from the server and written back")
  func carried() throws {
    let device = try JSONDecoder.nett.decode(
      CaptureDeviceHealth.self, from: Self.device(#", "securityDroppedCount": 3"#))
    #expect(device.securityDroppedCount == 3)
    #expect(device.unrecognisedCount == 2)
    #expect(try ModelFixture.encodedObject(device)["securityDroppedCount"] as? Int == 3)
  }

  @Test("a server without the count decodes as 0, not a failure")
  func olderServer() throws {
    let device = try JSONDecoder.nett.decode(CaptureDeviceHealth.self, from: Self.device(""))
    #expect(device.securityDroppedCount == 0)
    #expect(device.status == .received)
  }
}
