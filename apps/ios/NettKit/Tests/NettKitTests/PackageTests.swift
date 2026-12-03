import Testing
@testable import NettKit

@Suite("Package")
struct PackageTests {
  @Test("storage version is pinned at 1")
  func storageVersion() {
    #expect(NettKit.storageVersion == 1)
  }
}
