import Foundation
import Testing

@testable import NettKit

@Suite("Auth: pending PKCE sign-in")
struct PendingPKCETests {
  let clock = TestClock()

  func request(_ email: String = "person@example.com", verifier: String = "verifier-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") -> EmailSignInRequest {
    EmailSignInRequest(email: email, pkce: PKCE(verifier: verifier))
  }

  @Test("a sent link's verifier is kept in memory and in the Keychain")
  func saves() async throws {
    let keychain = InMemoryKeychain()
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    await store.save(request())
    let pending = try await store.current()
    #expect(pending.email == "person@example.com")
    #expect(pending.createdAt == clock.date)
    #expect(keychain.accounts == ["pkce"])
  }

  @Test("it survives the app being closed: a new store reads the Keychain")
  func survivesRelaunch() async throws {
    let keychain = InMemoryKeychain()
    await PendingPKCEStore(keychain: keychain, now: clock.now).save(request())
    let relaunched = PendingPKCEStore(keychain: keychain, now: clock.now)
    #expect(try await relaunched.current().verifier == "verifier-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
  }

  @Test("valid for exactly 15 minutes, then expired (said as expired, every time) and gone from the Keychain")
  func expires() async throws {
    let keychain = InMemoryKeychain()
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    await store.save(request())
    clock.advance(by: 15 * 60)
    _ = try await store.current()
    #expect(await store.active() != nil)
    clock.advance(by: 1)
    await #expect(throws: AuthError.linkExpired) { try await store.current() }
    await #expect(throws: AuthError.linkExpired) { try await store.current() }
    #expect(await store.active() == nil)
    #expect(keychain.accounts.isEmpty)
    // A relaunch no longer knows it was ever there.
    let relaunched = PendingPKCEStore(keychain: keychain, now: clock.now)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await relaunched.current() }
  }

  @Test("a lapse is forgotten by the next send and by clear")
  func lapseReset() async throws {
    let store = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    await store.save(request())
    clock.advance(by: 15 * 60 + 1)
    await #expect(throws: AuthError.linkExpired) { try await store.current() }
    await store.save(request())
    _ = try await store.current()
    await store.clear()
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await store.current() }
  }

  @Test("active() is the pending sign-in while in time, from memory or after a relaunch, and nothing else")
  func active() async throws {
    let keychain = InMemoryKeychain()
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    #expect(await store.active() == nil)
    await store.save(request())
    clock.advance(by: 60)
    let relaunched = PendingPKCEStore(keychain: keychain, now: clock.now)
    let pending = try #require(await relaunched.active())
    #expect(pending.email == "person@example.com")
    #expect(pending.createdAt == clock.date.addingTimeInterval(-60))
  }

  @Test("no pending sign-in: open the link on the iPhone that asked for it")
  func nothingPending() async {
    let store = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await store.current() }
  }

  @Test("cleared after use: single use")
  func singleUse() async throws {
    let keychain = InMemoryKeychain()
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    await store.save(request())
    await store.clear()
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await store.current() }
    #expect(keychain.accounts.isEmpty)
  }

  @Test("a resend to the same address reuses the verifier (any case, any spacing)")
  func reuse() async throws {
    let store = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    await store.save(request())
    clock.advance(by: 60)
    let again = await store.reusable(for: " Person@Example.com ")
    #expect(again?.verifier == "verifier-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
    #expect(await store.reusable(for: "someone@example.com") == nil)
  }

  @Test("an expired pending one is never reused")
  func noReuseAfterExpiry() async {
    let store = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    await store.save(request())
    clock.advance(by: 15 * 60 + 1)
    #expect(await store.reusable(for: "person@example.com") == nil)
  }

  @Test("a clock moved far back invalidates it; a small skew does not")
  func clockMovedBack() async throws {
    let store = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    await store.save(request())
    clock.advance(by: -30)
    _ = try await store.current()
    clock.advance(by: -60)
    await #expect(throws: AuthError.linkExpired) { try await store.current() }
  }

  @Test("an unreadable Keychain item is dropped, never used")
  func corrupt() async {
    let keychain = InMemoryKeychain(["pkce": Data("not json".utf8)])
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await store.current() }
    #expect(keychain.accounts.isEmpty)
  }

  @Test("a sent email keeps its address, time and verifier, also across a relaunch")
  func keepsAddressAcrossRelaunch() async throws {
    let keychain = InMemoryKeychain()
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    let pair = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
    await store.save(EmailSignInRequest(email: "person@example.com", pkce: pair))
    let relaunched = PendingPKCEStore(keychain: keychain, now: clock.now)
    let pending = try await relaunched.current()
    #expect(pending == PendingPKCE(verifier: pair.verifier, email: "person@example.com", createdAt: clock.date))
    #expect(await relaunched.reusable(for: "person@example.com") == pair)
  }

  @Test("an item an earlier build kept without a verifier still reads, and offers nothing to reuse")
  func itemWithoutVerifier() async throws {
    let json = #"{"email":"person@example.com","createdAt":\#(clock.date.timeIntervalSinceReferenceDate)}"#
    let keychain = InMemoryKeychain(["pkce": Data(json.utf8)])
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    #expect(try await store.current() == PendingPKCE(verifier: nil, email: "person@example.com", createdAt: clock.date))
    #expect(await store.reusable(for: "person@example.com") == nil)
  }

  @Test("a pending item saved before token-hash links existed still reads")
  func olderItemStillReads() async throws {
    let json = #"{"verifier":"v","email":"person@example.com","createdAt":\#(clock.date.timeIntervalSinceReferenceDate)}"#
    let keychain = InMemoryKeychain(["pkce": Data(json.utf8)])
    let store = PendingPKCEStore(keychain: keychain, now: clock.now)
    #expect(try await store.current().verifier == "v")
  }

  @Test("the verifier never appears in a description")
  func redacted() {
    let pending = PendingPKCE(verifier: "secret-verifier", email: "person@example.com", createdAt: clock.date)
    #expect(!String(describing: pending).contains("secret"))
    #expect(!String(describing: pending).contains("person@"))
  }
}
