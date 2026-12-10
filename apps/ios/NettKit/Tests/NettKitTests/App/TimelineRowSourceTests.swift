import Testing

/// At the largest text the Timeline's state mark kept its column beside the title, and words broke
/// mid-word ("Vegeta-bles"; simulator screenshots, 9 Dec 2026). At accessibility sizes the mark
/// goes above the title, as Home's account rows put their logo on its own line.
@Suite("Timeline: the row's mark at accessibility sizes")
struct TimelineRowSourceTests {
  @Test("the state mark goes above the title at accessibility sizes, beside it otherwise")
  func markAbove() throws {
    let source = try #require(try SwiftSource.files(in: ["Nett/Features/Timeline"]).first { $0.path.hasSuffix("TimelineScreen.swift") })
    #expect(source.matches(#"typeSize\.isAccessibilitySize\s*\?\s*AnyLayout\(VStackLayout\(alignment: \.leading"#).count == 1)
    #expect(source.matches(#"markAndTitle \{\s*TimelineStateMark\(state: item\.state\)"#).count == 1)
  }
}
