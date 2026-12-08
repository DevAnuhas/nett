#if canImport(LocalAuthentication)
  import Foundation
  import LocalAuthentication

  /// The real ask: `LAContext.evaluatePolicy(.deviceOwnerAuthentication)` (Face ID / Touch ID, with
  /// the passcode as the fallback). A fresh context per ask: a context remembers a success, and
  /// `LAContext` is not `Sendable`.
  public struct LocalDeviceOwnerAuthenticator: DeviceOwnerAuthenticating {
    public init() {}

    public func method() -> DeviceOwnerMethod {
      let context = LAContext()
      var error: NSError?
      guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { return .unavailable }
      // `biometryType` is only set after a canEvaluatePolicy call, and names the hardware even when
      // nothing is enrolled: the call's error says whether it can be used.
      var biometricError: NSError?
      let ready = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &biometricError)
      let refusal = ready ? nil : biometricError.flatMap { LAError.Code(rawValue: $0.code) }
      return Self.method(biometryType: context.biometryType, refusal: refusal)
    }

    /// The method from the hardware and why biometrics can't be used (nil: they can). Not enrolled,
    /// or not allowed for Nett, leaves the passcode; locked out still counts as Face ID (the
    /// passcode unlocks it, and it comes back). Exposed for tests.
    static func method(biometryType: LABiometryType, refusal: LAError.Code?) -> DeviceOwnerMethod {
      if refusal == .biometryNotEnrolled || refusal == .biometryNotAvailable { return .passcode }
      switch biometryType {
      case .faceID: return .faceID
      case .touchID: return .touchID
      case .opticID: return .opticID
      case .none: return .passcode
      @unknown default: return .passcode
      }
    }

    public func authenticate(reason: String) async -> DeviceOwnerOutcome {
      let context = LAContext()
      do {
        return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
          ? .success : .failed
      } catch let error as LAError {
        return Self.outcome(for: error.code)
      } catch {
        return .failed
      }
    }

    /// LocalAuthentication's refusals in the lock's terms (exposed for tests).
    static func outcome(for code: LAError.Code) -> DeviceOwnerOutcome {
      switch code {
      case .userCancel, .systemCancel, .appCancel, .userFallback: .cancelled
      case .passcodeNotSet: .unavailable
      default: .failed
      }
    }
  }
#endif
