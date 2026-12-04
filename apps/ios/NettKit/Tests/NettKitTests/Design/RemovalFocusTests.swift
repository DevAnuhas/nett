import Testing

@testable import NettKit

/// Where focus goes once an item leaves a list (owner, 4 Dec 2026): the next item, else the heading.
@Suite("Design: focus after an item leaves a list")
struct RemovalFocusTests {
  @Test("the next item takes focus; after the last, or the only one, the heading does")
  func order() {
    let ids = ["a", "b", "c"]
    #expect(RemovalFocus.after(removing: "a", from: ids) == .item("b"))
    #expect(RemovalFocus.after(removing: "b", from: ids) == .item("c"))
    #expect(RemovalFocus.after(removing: "c", from: ids) == .heading)
    #expect(RemovalFocus.after(removing: "a", from: ["a"]) == .heading)
  }

  @Test("an item that is not in the list leaves focus on the heading, never on nothing")
  func missing() {
    #expect(RemovalFocus.after(removing: "z", from: ["a", "b"]) == .heading)
    #expect(RemovalFocus.after(removing: "a", from: []) == .heading)
  }

  @Test("the same target asked again is a new request")
  func serial() {
    #expect(FocusRequest(RemovalFocus<String>.heading, serial: 1) != FocusRequest(.heading, serial: 2))
  }
}
