import Foundation
import Testing

@testable import NettKit

/// UX audit, 9 Dec 2026: each sign-in button was disabled only while its own work ran, so tapping "Email me
/// a sign-in link" while "Sign in with a passkey" (or the demo) was running started both. One
/// sign-in now runs at a time: the others wait, here and on screen (`isBusy`).
@Suite("Sign in: one sign-in at a time")
@MainActor
struct SignInBusyTests {
  let clock = TestClock()

  func model(_ replies: [RecordingTransport.Reply]) -> (SignInModel, RecordingTransport) {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: false, clock: clock)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending)
    return (SignInModel(service: service, now: clock.now), transport)
  }

  @Test("nothing is busy at rest")
  func rest() {
    let (model, _) = model([])
    #expect(!model.isBusy)
  }

  @Test("while the passkey sheet is up, the email and the demo start nothing; afterwards they work")
  func passkeyHoldsTheRest() async {
    let options = Shell.fixture("passkey-authentication-options")
    let (model, transport) = model([.json(200, options), .json(200, "{}")])
    model.email = "person@example.com"
    var busyDuring = false
    var requestsDuring = -1
    await model.signInWithPasskey { (_: PasskeyRequestOptions) async throws(AuthError) -> PasskeyAssertion in
      busyDuring = model.isBusy
      await model.sendEmail()
      await model.exploreDemo()
      requestsDuring = transport.requests.count
      throw AuthError.passkeyCancelled
    }
    #expect(busyDuring)
    #expect(requestsDuring == 1, "only the passkey's options went out")
    #expect(model.stage == .enterEmail)
    #expect(model.demoError == nil, "the demo never started")
    #expect(!model.isBusy)

    await model.sendEmail()
    #expect(model.stage == .sent(email: "person@example.com"), "once the passkey is done, the email goes")
    #expect(transport.requests.count == 2)
  }
}
