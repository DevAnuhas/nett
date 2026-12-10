import SwiftUI

// Every list and form in the app, on the owner's palette: the page behind, the card under every
// row (`Shared/Palette.swift`). A bare `List` or `Form` draws the system's neutral grey rows on
// the system's page, so a screen that forgot either colour stood out beside one that set them
// (owner, 9 Dec 2026: Home's cards were grey, Questions' were the palette's). A source scan keeps
// screens from building a bare one (`PaletteListScanTests`).
//
// A row that wants no card says so itself (`.listRowBackground(Color.clear)`): the row's own
// choice wins over the container's.

/// A `List` on the palette. List modifiers (`.listStyle`, `.refreshable`, `.searchable`) go on it
/// as they would on a `List`.
struct PaletteList<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    List { content.paletteRows() }.palettePage()
  }
}

/// A `Form` on the palette.
struct PaletteForm<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    Form { content.paletteRows() }.palettePage()
  }
}

extension View {
  /// The card under each row of this list content.
  fileprivate func paletteRows() -> some View {
    Group { self }.listRowBackground(Color.palette.card)
  }

  /// The page behind a list or form, in place of the system's grouped background.
  fileprivate func palettePage() -> some View {
    scrollContentBackground(.hidden)
      .background(Color.palette.page)
  }
}
