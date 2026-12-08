import NettKit
import SwiftUI

extension ButtonStyle where Self == SecondaryButtonStyle {
  static var nettSecondary: SecondaryButtonStyle {
    SecondaryButtonStyle(fill: Color.palette.card, border: Color.palette.border, destructive: Color.palette.danger)
  }
}
