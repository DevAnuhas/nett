import SwiftUI

/// A passive label for a status or scope. Its text can wrap and its icon is decorative.
public struct StatusTag: View {
  public enum Surface {
    case outlined
    case filled(Color)
  }

  let title: String
  let systemImage: String?
  let foreground: Color
  let surface: Surface

  public init(_ title: String, systemImage: String? = nil, foreground: Color, surface: Surface) {
    self.title = title
    self.systemImage = systemImage
    self.foreground = foreground
    self.surface = surface
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: ControlSpacing.medium, style: .continuous)
    HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.small) {
      if let systemImage {
        Image(systemName: systemImage).imageScale(.small).accessibilityHidden(true)
      }
      Text(title)
    }
    .font(.caption.weight(.medium))
    .foregroundStyle(foreground)
    .fixedSize(horizontal: false, vertical: true)
    .padding(.horizontal, ControlSpacing.medium)
    .padding(.vertical, ControlSpacing.small)
    .background {
      if case .filled(let color) = surface { shape.fill(color) }
    }
    .overlay {
      if case .outlined = surface { shape.strokeBorder(foreground.opacity(0.5), lineWidth: 1) }
    }
  }
}
