import NettKit
import SwiftUI

// The bar above a form's keyboard: Next while another of the form's fields follows, Done on the
// last (NettKit `KeyboardBarAction` decides which). Owner, 9 Dec 2026: Add account's number pads
// have no return key, so once one was up nothing put it away and the primary button sat under it.
//
// It is the form's own bottom inset, not the system's keyboard toolbar: iOS 26 floats a keyboard
// toolbar's items over the content, so its Next sat on top of the form's primary button (hosted UI
// test, 9 Dec 2026). As an inset it is laid out with the form: it rides on the keyboard, and the
// form's own bottom inset (its primary button) sits above it, never under it.
//
// One bar per form, applied once. `KeyboardBarScanTests` fails a form that has a number, decimal or
// phone pad and no bar, and any system keyboard toolbar in the app.

extension View {
  /// Next and Done above the keyboard for a form whose text fields are bound to `focus`
  /// (`.focused($focus, equals: .field)`). Bind every text field of the form: Done works through
  /// the binding, so a field outside it could not be put away from the bar. `order` lists the
  /// fields shown now, in the order Next walks them (leave out a field the form hides).
  ///
  /// When the form goes away (a pushed page, a picker, the sheet closing, another tab) its focus is
  /// cleared: a field still holding focus takes the keyboard back on return, and the pad came back
  /// on top of the form and its button (owner, 9 Dec 2026). Rows that open a page clear it sooner,
  /// as the page opens (`PlacesAmountRow(onOpen:)`), so the keyboard leaves with the form.
  func keyboardFieldBar<Field: Hashable>(_ focus: FocusState<Field?>.Binding, order: [Field]) -> some View {
    modifier(KeyboardFieldBar(focus: focus, order: order))
  }
}

extension View {
  /// A text field's place in its form's chain (UX audit, 9 Dec 2026: no form chained its fields):
  /// focused as `field`; its return key reads Next while another of `order` follows, and moves focus
  /// there, and Done on the last, where it puts the keyboard away. The same order as the bar's
  /// (`KeyboardBarAction`). Put it on the `TextField` itself, in place of `.focused(_:equals:)`.
  func chainedField<Field: Hashable>(_ focus: FocusState<Field?>.Binding, _ field: Field, order: [Field]) -> some View {
    let action = KeyboardBarAction(focused: field, order: order)
    return focused(focus, equals: field)
      .submitLabel(action == .done ? SubmitLabel.done : SubmitLabel.next)
      .onSubmit {
        switch action {
        case .next(let next): focus.wrappedValue = next
        case .done: focus.wrappedValue = nil
        }
      }
  }
}

private struct KeyboardFieldBar<Field: Hashable>: ViewModifier {
  let focus: FocusState<Field?>.Binding
  let order: [Field]

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        // Only while one of the form's fields has the keyboard.
        if let focused = focus.wrappedValue, order.contains(focused) {
          bar(KeyboardBarAction(focused: focused, order: order))
        }
      }
      .onDisappear { focus.wrappedValue = nil }
  }

  private func bar(_ action: KeyboardBarAction<Field>) -> some View {
    HStack {
      Spacer()
      switch action {
      case .next(let field):
        Button("Next") { focus.wrappedValue = field }
          .accessibilityIdentifier("keyboard-next")
      case .done:
        Button("Done") { focus.wrappedValue = nil }
          .fontWeight(.semibold)
          .accessibilityIdentifier("keyboard-done")
      }
    }
    .buttonStyle(.borderless)
    .tint(Color.palette.accent)
    .frame(minHeight: ControlSpacing.minimumTarget)
    .padding(.horizontal, 16)
    .background(.bar)
  }
}
