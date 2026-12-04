import Foundation
import Testing

@testable import NettKit

@Suite("Undo: toasts after writes, each with its own 8 seconds")
@MainActor
struct UndoCenterTests {
  let clock = TestClock()

  /// Counts the actions that ran, by name.
  @MainActor final class Ran {
    var names: [String] = []
  }

  @Test("a second write within 8 s keeps the first one's Undo, each expiring on its own clock")
  func twoWrites() async {
    let center = UndoCenter(now: clock.now)
    let ran = Ran()
    let first = center.show("Filed 12 as Groceries") { ran.names.append("first") }
    clock.advance(by: 5)
    let second = center.show("Added Rs 850.00 spend") { ran.names.append("second") }
    #expect(center.items == [first, second])
    #expect(center.nextDeadline == first.deadline)

    clock.advance(by: 3)  // the first has had its 8 s
    center.expire()
    #expect(center.items == [second])
    await center.perform(second)
    #expect(ran.names == ["second"])
    #expect(center.items.isEmpty)
  }

  @Test("nothing goes before its 8 s; with VoiceOver, 20 s")
  func lifetimes() {
    let center = UndoCenter(now: clock.now)
    let item = center.show("Filed") {}
    clock.advance(by: 7.9)
    center.expire()
    #expect(center.items == [item])
    clock.advance(by: 0.1)
    center.expire()
    #expect(center.items.isEmpty)

    let reading = UndoCenter(now: clock.now, isVoiceOverRunning: { true })
    let spoken = reading.show("Filed") {}
    clock.advance(by: 19)
    reading.expire()
    #expect(reading.items == [spoken])
  }

  @Test("a notice never pushes out a pending Undo; a fourth write pushes out a notice first")
  func notices() {
    let center = UndoCenter(now: clock.now)
    let a = center.show("A") {}
    let b = center.show("B") {}
    let c = center.show("C") {}
    #expect(center.notify("Answered") == nil, "full of Undos: only announced")
    #expect(center.items == [a, b, c])

    center.dismiss(b)
    let notice = center.notify("Answered")
    #expect(notice != nil && notice?.hasAction == false && notice?.actionLabel == "OK")
    let d = center.show("D") {}
    #expect(center.items == [a, c, d], "the notice made room")
    let e = center.show("E") {}
    #expect(center.items == [c, d, e], "then the oldest Undo")
  }

  @Test("a notice's button only dismisses it; an action runs once and its follow-up stays")
  func perform() async {
    let center = UndoCenter(now: clock.now)
    let ran = Ran()
    let notice = center.notify("Answered")!
    await center.perform(notice)
    #expect(center.items.isEmpty)

    var retry: UndoCenter.Item?
    let item = center.show("Filed") {
      ran.names.append("undo")
      retry = center.show("Couldn't undo that.", actionLabel: "Try again") {}
    }
    await center.perform(item)
    await center.perform(item)
    #expect(ran.names == ["undo"])
    #expect(center.items == [retry].compactMap { $0 })
    #expect(center.running == nil)
  }

  @Test("each toast is announced; sign-out clears them all")
  func announceAndClear() {
    final class Spoken: @unchecked Sendable { var lines: [String] = [] }
    let spoken = Spoken()
    let center = UndoCenter(now: clock.now, announce: { spoken.lines.append($0) })
    center.show("Filed 12 as Groceries") {}
    center.notify("Answered")
    #expect(spoken.lines == ["Filed 12 as Groceries. Undo available.", "Answered"])
    center.dismissAll()
    #expect(center.items.isEmpty && center.nextDeadline == nil)
  }
}
