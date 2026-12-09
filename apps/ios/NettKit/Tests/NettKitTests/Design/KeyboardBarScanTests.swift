import Foundation
import Testing

/// Owner, 9 Dec 2026: in Add account the number pads had no return key, so once one was up nothing
/// put it away, and the primary button sat under it. Every form with a number, decimal or phone pad
/// now applies the one keyboard bar (`keyboardFieldBar`, Nett/Components/KeyboardFieldBar.swift):
/// Next and Done above the keyboard. These scans keep a new pad from arriving without it, and keep
/// bars in that one place (one per field would draw one bar per field).
@Suite("Design: every number pad has Next or Done above it")
struct KeyboardBarScanTests {
  static let component = "Nett/Components/KeyboardFieldBar.swift"

  /// Keyboards without a return key.
  static let pads = #"\.(numberPad|decimalPad|phonePad|asciiCapableNumberPad)\b"#

  /// What is wrong in `source`: a pad in a view that has no bar, through itself or its form's frame
  /// (a view of the same file that builds it or that it is built on), or one view with two bars.
  static func problems(in source: SwiftSource) -> [String] {
    let structs = source.structs
    let bars = source.matches(#"\.keyboardFieldBar\("#).map(\.lowerBound)
    func innermost(_ offset: Int) -> SwiftSource.Declaration? {
      structs.filter { $0.span.contains(offset) }.min { $0.span.count < $1.span.count }
    }
    func applies(_ view: SwiftSource.Declaration) -> Bool { bars.contains { view.span.contains($0) } }
    func builds(_ view: SwiftSource.Declaration, _ name: String) -> Bool {
      source.matches(#"(?<![A-Za-z0-9_.])\#(name)(?=\s*[\(\{])"#).contains { view.span.contains($0.lowerBound) }
    }

    var problems: [String] = []
    let pads = source.spans(of: #"\.keyboardType\b"#).filter {
      source.text($0).range(of: Self.pads, options: .regularExpression) != nil
    }
    for pad in pads {
      let line = source.line(at: pad.lowerBound)
      guard let owner = innermost(pad.lowerBound) else {
        problems.append("\(source.path):\(line): a pad outside any view")
        continue
      }
      let framed = structs.contains { other in
        other.name != owner.name && applies(other) && (builds(owner, other.name) || builds(other, owner.name))
      }
      if !applies(owner) && !framed {
        problems.append("\(source.path):\(line): \(owner.name) has a pad with no return key and no keyboardFieldBar")
      }
    }
    for view in structs where bars.filter({ innermost($0)?.name == view.name }).count > 1 {
      problems.append("\(source.path):\(source.line(at: view.span.lowerBound)): \(view.name) applies keyboardFieldBar twice")
    }
    return problems
  }

  static func source(_ path: String) throws -> SwiftSource {
    try #require(try SwiftSource.files(in: ["Nett"]).first { $0.path == path }, "\(path) is gone")
  }

  @Test("every view with a number, decimal or phone pad applies the keyboard bar, once")
  func everyPad() throws {
    let problems = try SwiftSource.files(in: ["Nett"]).flatMap(Self.problems(in:))
    #expect(problems.isEmpty, "\n\(problems.joined(separator: "\n"))")
  }

  /// iOS 26 floats a keyboard toolbar's items over the content: its Next sat on the form's primary
  /// button (hosted UI test, 9 Dec 2026). The bar is the form's own bottom inset instead.
  @Test("no system keyboard toolbar anywhere: the bar is a bottom inset, with the UI tests' identifiers")
  func onePlace() throws {
    for file in try SwiftSource.files(in: ["Nett"]) {
      let toolbars = file.matches(#"placement:\s*\.keyboard\b"#)
      #expect(toolbars.isEmpty, "\(file.path): line \(toolbars.map { file.line(at: $0.lowerBound) }): use keyboardFieldBar")
    }
    let bar = try Self.source(Self.component)
    #expect(bar.matches(#"\.safeAreaInset\(edge: \.bottom, spacing: 0\)"#).count == 1)
    let literals = bar.literals.map { bar.literal($0) }
    #expect(literals.filter { $0 == "keyboard-next" }.count == 1)
    #expect(literals.filter { $0 == "keyboard-done" }.count == 1)
  }

  /// The forms audited on 9 Dec 2026 (every pad in the app then, Sign in's code aside): each applies
  /// the bar on its form, and keeps its primary button in a bottom safe-area inset of that form, so
  /// the button rides above the keyboard and its bar.
  @Test(
    "the audited forms apply the bar on the form that keeps the primary button above the keyboard",
    arguments: [
      ("Nett/Features/Accounts/AddAccountSheet.swift", "AddAccountForm_"),
      ("Nett/Features/Accounts/AccountDetailScreen.swift", "AddAliasSheet"),
      ("Nett/Features/Plan/PlanSheets.swift", "PlanForm"),
    ])
  func audited(_ path: String, _ view: String) throws {
    let source = try Self.source(path)
    let form = try #require(source.structs.first { $0.name == view }, "\(view) is gone")
    let chains = source.matches(#"(?<![A-Za-z0-9_.])PaletteForm(?=\s*[({])"#)
      .filter { form.span.contains($0.lowerBound) }
      .map { match in
        let callEnd = source.skipCall(from: match.upperBound)
        return source.text(callEnd..<source.skipModifiers(from: callEnd))
      }
    #expect(chains.count == 1, "\(view): one form")
    let chain = try #require(chains.first)
    #expect(chain.contains(".safeAreaInset(edge: .bottom)"), "\(view): the primary button is not in a bottom inset")
    #expect(chain.contains("PlacesSheetFooter("), "\(view): the primary button is not PlacesSheetFooter")
    #expect(chain.contains(".keyboardFieldBar("), "\(view): no keyboard bar on the form")
  }

  @Test("Notifications' threshold has the bar on its form (its save is the section's own button)")
  func notifications() throws {
    let source = try Self.source("Nett/Features/Settings/NotificationsScreen.swift")
    let screen = try #require(source.structs.first { $0.name == "NotificationsScreen" })
    #expect(source.text(screen.span).contains(".keyboardFieldBar($focus, order: [.threshold])"))
  }

  @Test("Add account puts the keyboard away as the bank picker and the starting balance open")
  func addAccountClearsFocus() throws {
    let source = try Self.source("Nett/Features/Accounts/AddAccountSheet.swift")
    #expect(source.matches(#"InstitutionPicker\(kind:[^()]*\)\s*\.onAppear\(perform: putKeyboardAway\)"#).count == 1)
    #expect(source.matches(#"PlacesAmountRow\([^)]*onOpen: putKeyboardAway\)"#).count == 1)
    #expect(source.matches(#"func putKeyboardAway\(\) \{\s*focus = nil\s*\}"#).count == 1)
    let places = try Self.source("Nett/Features/Accounts/PlacesViews.swift")
    #expect(places.matches(#"PlacesAmountPage\([^)]*\)\s*\.onAppear\(perform: onOpen\)"#).count == 1)
  }

  @Test("the primary action keeps the identifier the UI tests find it by")
  func primaryIdentifier() throws {
    let places = try Self.source("Nett/Features/Accounts/PlacesViews.swift")
    let footer = try #require(places.structs.first { $0.name == "PlacesSheetFooter" })
    let literals = places.literals.filter { footer.span.contains($0.lowerBound) }.map { places.literal($0) }
    #expect(literals.contains("nett-primary-action"))
  }

  // MARK: The scan itself

  @Test("the scan catches a pad with no bar, a bar in an unrelated view and two bars, and passes a framed form")
  func scanCatches() {
    func problems(_ text: String) -> [String] { Self.problems(in: SwiftSource(path: "Nett/Sample.swift", text: text)) }
    #expect(
      problems(
        """
        struct Bare: View {
          var body: some View { PaletteForm { TextField("Card", text: $card).keyboardType(.numberPad) } }
        }
        """
      ).count == 1)
    #expect(
      problems(
        """
        struct Either: View {
          var body: some View { TextField("Alias", text: $alias).keyboardType(kind == .payee ? .default : .numberPad) }
        }
        """
      ).count == 1)
    #expect(
      problems(
        """
        struct Own: View {
          var body: some View {
            PaletteForm { TextField("Card", text: $card).keyboardType(.decimalPad).focused($focus, equals: .card) }
              .keyboardFieldBar($focus, order: [.card])
          }
        }
        """
      ).isEmpty)
    #expect(
      problems(
        """
        struct Frame<Content: View>: View {
          var body: some View { PaletteForm { content($focus) }.keyboardFieldBar($focus, order: fields) }
        }
        struct Sheet: View {
          var body: some View { Frame(fields: [.price]) { focus in TextField("Price", text: $price).keyboardType(.decimalPad) } }
        }
        struct Section: View {
          var body: some View { TextField("Limit", text: $limit).keyboardType(.numberPad) }
        }
        struct Screen: View {
          var body: some View { PaletteForm { Section() }.keyboardFieldBar($focus, order: [.limit]) }
        }
        """
      ).isEmpty)
    #expect(
      problems(
        """
        struct Unrelated: View {
          var body: some View { PaletteForm { Text("x") }.keyboardFieldBar($focus, order: []) }
        }
        struct Lonely: View {
          var body: some View { TextField("Phone", text: $phone).keyboardType(.phonePad) }
        }
        """
      ).count == 1)
    #expect(
      problems(
        """
        struct Twice: View {
          var body: some View {
            PaletteForm {
              TextField("A", text: $a).keyboardType(.numberPad).keyboardFieldBar($focus, order: [.a])
              TextField("B", text: $b).keyboardType(.numberPad).keyboardFieldBar($focus, order: [.b])
            }
          }
        }
        """
      ).count == 1)
    #expect(
      problems(
        """
        struct Email: View {
          var body: some View { TextField("Email", text: $email).keyboardType(.emailAddress) }
        }
        """
      ).isEmpty)
  }
}

extension SwiftSource {
  /// A `struct` declared in the file, with the span of its body (`{` to the matching `}`).
  struct Declaration {
    let name: String
    let span: Range<Int>
  }

  /// Every `struct` in the file, nested ones included, in the order they appear.
  var structs: [Declaration] {
    matches(#"(?<![A-Za-z0-9_])struct\s+[A-Za-z_][A-Za-z0-9_]*"#).compactMap { match in
      guard let name = text(match).split(whereSeparator: \.isWhitespace).last,
        let brace = code[match.upperBound...].firstIndex(of: UInt8(ascii: "{"))
      else { return nil }
      return Declaration(name: String(name), span: brace..<skipCall(from: brace))
    }
  }
}
