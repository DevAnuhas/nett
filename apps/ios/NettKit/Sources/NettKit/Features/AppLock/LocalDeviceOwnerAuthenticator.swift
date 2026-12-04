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
      // `biometryType` is only set after a canEvaluatePolicy call.
      _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
      switch context.biometryType {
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
