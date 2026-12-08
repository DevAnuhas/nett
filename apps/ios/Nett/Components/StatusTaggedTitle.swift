import NettKit
import SwiftUI

/// A row title with passive metadata. Stack them when their full text needs more room.
struct StatusTaggedTitle: View {
  let title: String
  let status: String

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.medium) {
        name
        tag
      }
      VStack(alignment: .leading, spacing: ControlSpacing.extraSmall) {
        name
        tag
      }
    }
  }

  private var name: some View { Text(title).foregroundStyle(Color.palette.textPrimary) }

  private var tag: some View {
    StatusTag(status, foreground: Color.palette.textMuted, surface: .filled(Color.palette.raised))
  }
}
