import NettKit
import SwiftUI

// The bar above a form's keyboard: Next while another of the form's fields follows, Done on the
// last (NettKit `KeyboardBarAction` decides which). Owner, 9 Dec 2026: Add account's number pads
// have no return key, so once one was up nothing put it away and the primary button sat under it.
//
// One bar per form: a keyboard toolbar on each field draws one bar per field, so the form applies
// this once, inside its NavigationStack (the toolbar belongs to the page that shows the field).
// `KeyboardBarScanTests` fails a form that has a number, decimal or phone pad and no bar, and any
// keyboard toolbar outside this file.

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
      .toolbar {
        ToolbarItemGroup(placement: .keyboard) {
          Spacer()
          switch KeyboardBarAction(focused: focus.wrappedValue, order: order) {
          case .next(let field):
            Button("Next") { focus.wrappedValue = field }
              .accessibilityIdentifier("keyboard-next")
          case .done:
            Button("Done") { focus.wrappedValue = nil }
              .accessibilityIdentifier("keyboard-done")
          }
        }
      }
      .onDisappear { focus.wrappedValue = nil }
  }
}
