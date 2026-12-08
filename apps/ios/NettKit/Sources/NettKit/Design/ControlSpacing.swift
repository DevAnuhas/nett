import CoreGraphics

/// An optically rounded progression for control interiors. From 8 pt, the adjacent steps
/// approximate multiples and divisions of phi. System text and touch targets set their own sizes.
public enum ControlSpacing {
  public static let extraSmall: CGFloat = 3
  public static let small: CGFloat = 5
  public static let medium: CGFloat = 8
  public static let large: CGFloat = 13
  public static let extraLarge: CGFloat = 21
  public static let minimumTarget: CGFloat = 44
}
