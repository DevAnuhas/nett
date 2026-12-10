import Testing

@testable import NettKit

/// The bar above a form's keyboard (owner, 9 Dec 2026): Next while another field follows, Done on
/// the last, so a number pad, which has no return key, can always be put away.
@Suite("Design: the keyboard bar's Next and Done")
struct KeyboardBarActionTests {
  enum Field: Hashable {
    case name, cardEnding, accountNumber
  }

  private func action(_ focused: Field?, _ order: [Field]) -> KeyboardBarAction<Field> {
    KeyboardBarAction(focused: focused, order: order)
  }

  @Test("Next goes to the field after the focused one, in the form's order")
  func next() {
    let order: [Field] = [.name, .cardEnding, .accountNumber]
    #expect(action(.name, order) == .next(.cardEnding))
    #expect(action(.cardEnding, order) == .next(.accountNumber))
  }

  @Test("the last field gets Done")
  func doneOnTheLast() {
    #expect(action(.accountNumber, [.name, .cardEnding, .accountNumber]) == .done)
    #expect(action(.name, [.name]) == .done)
  }

  @Test("the order is the form's as shown, not the cases': a hidden field is skipped")
  func formOrder() {
    // A wallet has no numbers: its form lists the name only.
    #expect(action(.name, [.name]) == .done)
    #expect(action(.accountNumber, [.accountNumber, .name]) == .next(.name))
    #expect(action(.name, [.name, .accountNumber]) == .next(.accountNumber))
  }

  @Test("Done when nothing is focused, or the focused field is not in the order: Next never points nowhere")
  func doneOtherwise() {
    #expect(action(nil, [.name, .cardEnding]) == .done)
    #expect(action(.accountNumber, [.name, .cardEnding]) == .done)
    #expect(action(.name, []) == .done)
    #expect(action(nil, []) == .done)
  }
}
