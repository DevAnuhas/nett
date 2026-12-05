import Foundation

@testable import NettKit

extension AIProfileFields {
  /// The fields as the server sends them, for tests. `consented` defaults to the server's rule with
  /// people from before AI needing the notice (`AI_POLICY.existingPeopleNeedNotice`, on): only an
  /// agreement to `server`'s version counts.
  static func sample(
    on: Bool, consent: AIConsent?, consented: Bool? = nil, server: String = AIDisclosure.current.version
  ) -> AIProfileFields {
    AIProfileFields(
      aiEnabled: on, aiConsent: consent, aiConsented: consented ?? (consent?.version == server),
      aiDisclosureVersion: server)
  }
}
