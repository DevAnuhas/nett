// The app's primary button: NettKit's `PrimaryButtonStyle` (drawn and measured by `swift test`)
// with the palette's accent and on-accent colours. Compiled into the app and the widget extension;
// the share extension has its own `.nettPrimary` on NettKit's `AccentRole` (it has no palette).
import NettKit
import SwiftUI

extension ButtonStyle where Self == PrimaryButtonStyle {
  /// The one primary button of a screen (trust rule 4): the accent fill with the label, icon and
  /// spinner in `onAccent`, light and dark. Show work with `WorkingLabel` and `.buttonWork(_:)`.
  static var nettPrimary: PrimaryButtonStyle {
    PrimaryButtonStyle(fill: Color.palette.accent, onFill: Color.palette.onAccent)
  }
}

/// A screen's primary button, named for its outcome (trust rule 1): `.nettPrimary` around a
/// `WorkingLabel`, full width unless `fillsWidth` is false.
///
/// While `work` is `.working` (or `.done`) it is disabled and shows a spinner (a checkmark) in the
/// icon's place, or over the hidden title when there is no icon: the button never changes size.
/// Add `.controlSize(.large)` for a bottom bar and `.disabled(_:)` for "can't yet".
struct PrimaryButton: View {
  let title: String
  var systemImage: String?
  var work: ButtonWork
  var fillsWidth: Bool
  var sizingTitle: String?
  let action: () -> Void

  init(
    _ title: String, systemImage: String? = nil, work: ButtonWork = .idle, fillsWidth: Bool = true,
    sizingTitle: String? = nil,
    action: @escaping () -> Void
  ) {
    self.title = title
    self.systemImage = systemImage
    self.work = work
    self.fillsWidth = fillsWidth
    self.sizingTitle = sizingTitle
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      WorkingLabel(title, systemImage: systemImage, sizingTitle: sizingTitle)
        .frame(maxWidth: fillsWidth ? .infinity : nil)
    }
    .buttonStyle(.nettPrimary)
    .buttonWork(work)
  }
}

#Preview("Primary button states") {
  VStack(spacing: 16) {
    PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill") {}
    PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill", work: .working) {}
    PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill", work: .done) {}
    PrimaryButton("Record Rs 4,500.00 counted") {}.controlSize(.large)
    PrimaryButton("Record Rs 4,500.00 counted", work: .working) {}.controlSize(.large)
    PrimaryButton("Type what you counted") {}.disabled(true)
  }
  .padding()
  .background(Color.palette.page)
}

#Preview("Primary button states, dark, large text") {
  VStack(spacing: 16) {
    PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill") {}
    PrimaryButton("Add a passkey", systemImage: "person.badge.key.fill", work: .working) {}
    PrimaryButton("Record Rs 4,500.00 counted", work: .working) {}.controlSize(.large)
  }
  .padding()
  .background(Color.palette.page)
  .preferredColorScheme(.dark)
  .dynamicTypeSize(.accessibility3)
}
