import SwiftUI

/// How every sheet the app owns is presented (owner rule UI6, 4 Dec 2026): at the full available
/// height, every time it opens, reopened or nested, never at a medium or half height with fields
/// or options hidden until a swipe. It stays the normal rounded sheet: Close or Cancel and a swipe
/// down still dismiss it.
///
/// There is one detent, so there is nothing to select and nothing to remember between openings:
/// each presentation starts, and stays, at `.large`. Content taller than the sheet scrolls; a
/// fixed primary button sits in `.safeAreaInset(edge: .bottom)` so it never covers what is above
/// it, and rides above the keyboard.
///
/// System alerts, confirmation dialogs, menus and the file, photo and camera pickers are the
/// system's own and keep its presentation.
public enum SheetPolicy {
  /// The only detent an app-owned sheet has.
  public static let detents: Set<PresentationDetent> = [.large]
}

extension View {
  /// A sheet the app owns, presented by `SheetPolicy` (use it instead of `.sheet(isPresented:)`).
  public func nettSheet<Content: View>(
    isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping () -> Content
  ) -> some View {
    sheet(isPresented: isPresented, onDismiss: onDismiss) {
      content().presentationDetents(SheetPolicy.detents)
    }
  }

  /// A sheet the app owns for an item, presented by `SheetPolicy` (instead of `.sheet(item:)`).
  public func nettSheet<Item: Identifiable, Content: View>(
    item: Binding<Item?>, onDismiss: (() -> Void)? = nil, @ViewBuilder content: @escaping (Item) -> Content
  ) -> some View {
    sheet(item: item, onDismiss: onDismiss) { item in
      content(item).presentationDetents(SheetPolicy.detents)
    }
  }
}
