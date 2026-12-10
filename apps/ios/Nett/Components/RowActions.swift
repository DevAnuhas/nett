import NettKit
import SwiftUI

/// A row's own buttons (Edit and Forget, Rename and Remove): side by side while each fits at its
/// whole width, one under the other when they don't (large text, long labels), so no label breaks
/// inside a word (UX audit, 9 Dec 2026).
struct RowActions<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: ControlSpacing.large) { content }
      VStack(alignment: .leading, spacing: ControlSpacing.medium) { content }
    }
  }
}

extension View {
  /// A row with one destructive action ("Revoke", "Disconnect"): the row, then the action as a
  /// visible button (row actions look tappable, trust rule 7; UX audit, 9 Dec 2026), mirrored by swipe,
  /// menu and VoiceOver. While it works the spinner takes the icon's place and the button keeps its
  /// size (trust rule 5; it used to be swapped for a bare spinner). At accessibility text sizes the
  /// button goes under the row (UX audit, 9 Dec 2026). Put VoiceOver's focus and label on the row before this.
  func removableRow(
    _ label: String, systemImage: String = "xmark.circle", busy: Bool, action: @escaping () -> Void
  ) -> some View {
    modifier(RemovableRow(label: label, systemImage: systemImage, busy: busy, action: action))
  }
}

private struct RemovableRow: ViewModifier {
  let label: String
  let systemImage: String
  let busy: Bool
  let action: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  func body(content: Content) -> some View {
    layout {
      content.frame(maxWidth: .infinity, alignment: .leading)
      Button(role: .destructive, action: action) {
        WorkingLabel(label, systemImage: systemImage)
      }
      .actionTone(.destructive)
      .buttonStyle(.nettSecondary)
      .buttonWork(.working(when: busy))
      .frame(minHeight: ControlSpacing.minimumTarget)
    }
    .swipeActions { Button(label, role: .destructive, action: action) }
    .contextMenu { Button(label, systemImage: systemImage, role: .destructive, action: action) }
    .accessibilityAction(named: Text(label), action)
  }

  private var layout: AnyLayout {
    typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: ControlSpacing.medium))
      : AnyLayout(HStackLayout(spacing: ControlSpacing.medium))
  }
}

#Preview("Row actions") {
  PaletteList {
    Text("Laptop agent").removableRow("Revoke", busy: false) {}
    Text("Sample phone").removableRow("Revoke", busy: true) {}
    RowActions {
      Button("Edit", systemImage: "pencil") {}.buttonStyle(.nettSecondary)
      Button("Forget", systemImage: "trash", role: .destructive) {}
        .actionTone(.destructive)
        .buttonStyle(.nettSecondary)
    }
  }
}
