import Foundation

/// A Swift file with its comments and string literals blanked out, for scanning code structure.
///
/// `code` has the same length and line breaks as the text: comments and the contents of string
/// literals (interpolations included) become spaces, the quotes stay. So a rule that searches
/// `code` sees only code ("`.borderedProminent`" in a comment or a label does not count), and
/// brackets can be matched without strings throwing the count off. Raw strings (`#"..."#`) are not
/// handled: `unsupported` lists where they appear, and the scan test fails on them.
struct SwiftSource {
  let path: String
  let code: [UInt8]
  let unsupported: [Int]

  init(path: String, text: String) {
    self.path = path
    (code, unsupported) = Self.mask(Array(text.utf8))
  }

  /// 1-based line of a byte offset.
  func line(at offset: Int) -> Int {
    code[..<min(offset, code.count)].reduce(1) { $1 == UInt8(ascii: "\n") ? $0 + 1 : $0 }
  }

  /// The code of a 1-based line (comments and string contents blanked).
  func lineText(_ line: Int) -> String {
    let lines = code.split(separator: UInt8(ascii: "\n"), omittingEmptySubsequences: false)
    return line >= 1 && line <= lines.count ? String(decoding: lines[line - 1], as: UTF8.self) : ""
  }

  /// `code[range]` as a string.
  func text(_ range: Range<Int>) -> String { String(decoding: code[range], as: UTF8.self) }

  /// Byte offsets where `pattern` matches `code`.
  func matches(_ pattern: String) -> [Range<Int>] {
    let string = text(0..<code.count)
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
    return regex.matches(in: string, range: NSRange(string.startIndex..., in: string)).compactMap { match in
      Range(match.range, in: string).map {
        string.utf8.distance(from: string.startIndex, to: $0.lowerBound)
          ..< string.utf8.distance(from: string.startIndex, to: $0.upperBound)
      }
    }
  }

  // MARK: Expressions

  /// A `Button` call: its arguments and trailing closures (`call`), and the modifiers chained after
  /// it (`modifiers`), e.g. `Button { ... } label: { ... }` and `.buttonStyle(...).disabled(...)`.
  struct ButtonCall {
    let line: Int
    let call: String
    let modifiers: String
  }

  /// Every `Button(` / `Button {` in the file (not `PrimaryButton`, not `ButtonStyle`).
  var buttonCalls: [ButtonCall] {
    matches(#"(?<![A-Za-z0-9_.])Button(?=\s*[({])"#).map { match in
      let callEnd = skipCall(from: match.upperBound)
      let chainEnd = skipModifiers(from: callEnd)
      return ButtonCall(
        line: line(at: match.lowerBound), call: text(match.lowerBound..<callEnd), modifiers: text(callEnd..<chainEnd))
    }
  }

  /// The content of every `.swipeActions { ... }` (its arguments and closure).
  var swipeActions: [(line: Int, content: String)] {
    matches(#"\.swipeActions\b"#).map { match in
      (line(at: match.lowerBound), text(match.upperBound..<skipCall(from: match.upperBound)))
    }
  }

  /// After a callee: optional `(...)`, then trailing closures `{ ... }` and `label: { ... }`.
  func skipCall(from start: Int) -> Int {
    var i = skipSpace(from: start, newlines: false)
    if i < code.count, code[i] == UInt8(ascii: "(") { i = skipBracket(from: i) }
    while true {
      let next = skipSpace(from: i, newlines: true)
      if next < code.count, code[next] == UInt8(ascii: "{") {
        i = skipBracket(from: next)
      } else if let label = labelledClosure(at: next) {
        i = skipBracket(from: label)
      } else {
        return i
      }
    }
  }

  /// Modifiers chained after an expression: `.name`, optionally with `(...)` and `{ ... }`.
  func skipModifiers(from start: Int) -> Int {
    var i = start
    while true {
      let next = skipSpace(from: i, newlines: true)
      guard next + 1 < code.count, code[next] == UInt8(ascii: "."), Self.isIdentifier(code[next + 1]) else { return i }
      var end = next + 1
      while end < code.count, Self.isIdentifier(code[end]) { end += 1 }
      i = skipCall(from: end)
    }
  }

  /// At `name: {`, the offset of the `{`.
  private func labelledClosure(at start: Int) -> Int? {
    var i = start
    while i < code.count, Self.isIdentifier(code[i]) { i += 1 }
    guard i > start, i < code.count, code[i] == UInt8(ascii: ":") else { return nil }
    let brace = skipSpace(from: i + 1, newlines: false)
    return brace < code.count && code[brace] == UInt8(ascii: "{") ? brace : nil
  }

  /// From an opening `(`, `[` or `{`, the offset after its match (or the end of the file).
  private func skipBracket(from open: Int) -> Int {
    var depth = 0
    var i = open
    while i < code.count {
      switch code[i] {
      case UInt8(ascii: "("), UInt8(ascii: "["), UInt8(ascii: "{"): depth += 1
      case UInt8(ascii: ")"), UInt8(ascii: "]"), UInt8(ascii: "}"):
        depth -= 1
        if depth == 0 { return i + 1 }
      default: break
      }
      i += 1
    }
    return code.count
  }

  private func skipSpace(from start: Int, newlines: Bool) -> Int {
    var i = start
    while i < code.count,
      code[i] == UInt8(ascii: " ") || code[i] == UInt8(ascii: "\t") || (newlines && code[i] == UInt8(ascii: "\n"))
    {
      i += 1
    }
    return i
  }

  private static func isIdentifier(_ byte: UInt8) -> Bool {
    (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(byte) || (UInt8(ascii: "A")...UInt8(ascii: "Z")).contains(byte)
      || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(byte) || byte == UInt8(ascii: "_")
  }

  // MARK: Masking

  private enum Context {
    /// Code; inside a string interpolation, with its open parentheses.
    case code(interpolation: Int?)
    case string(multiline: Bool)
  }

  /// Blanks comments and string contents (see the type's comment).
  static func mask(_ bytes: [UInt8]) -> (code: [UInt8], unsupported: [Int]) {
    let (space, newline, quote, slash, star, backslash) = (
      UInt8(ascii: " "), UInt8(ascii: "\n"), UInt8(ascii: "\""), UInt8(ascii: "/"), UInt8(ascii: "*"), UInt8(ascii: "\\")
    )
    var out = bytes
    var unsupported: [Int] = []
    var stack: [Context] = [.code(interpolation: nil)]
    var i = 0
    func at(_ offset: Int) -> UInt8? { offset < bytes.count ? bytes[offset] : nil }
    func blank(_ range: Range<Int>) {
      for j in range where j < bytes.count && bytes[j] != newline { out[j] = space }
    }
    func isTripleQuote(_ offset: Int) -> Bool { at(offset) == quote && at(offset + 1) == quote && at(offset + 2) == quote }

    while i < bytes.count {
      let inString = stack.count > 1
      switch stack.last {
      case .code(let interpolation)?:
        if bytes[i] == slash, at(i + 1) == slash {
          var end = i
          while end < bytes.count, bytes[end] != newline { end += 1 }
          blank(i..<end)
          i = end
        } else if bytes[i] == slash, at(i + 1) == star {
          var (end, depth) = (i + 2, 1)
          while end < bytes.count, depth > 0 {
            if bytes[end] == slash, at(end + 1) == star {
              depth += 1
              end += 2
            } else if bytes[end] == star, at(end + 1) == slash {
              depth -= 1
              end += 2
            } else {
              end += 1
            }
          }
          blank(i..<end)
          i = end
        } else if bytes[i] == UInt8(ascii: "#"), at(i + 1) == quote || at(i + 1) == UInt8(ascii: "#") {
          unsupported.append(i)
          i += 1
        } else if isTripleQuote(i) {
          if inString { blank(i..<i + 3) }
          stack.append(.string(multiline: true))
          i += 3
        } else if bytes[i] == quote {
          if inString { blank(i..<i + 1) }
          stack.append(.string(multiline: false))
          i += 1
        } else if let depth = interpolation, bytes[i] == UInt8(ascii: "(") {
          stack[stack.count - 1] = .code(interpolation: depth + 1)
          blank(i..<i + 1)
          i += 1
        } else if let depth = interpolation, bytes[i] == UInt8(ascii: ")") {
          blank(i..<i + 1)
          if depth == 1 { stack.removeLast() } else { stack[stack.count - 1] = .code(interpolation: depth - 1) }
          i += 1
        } else {
          if inString { blank(i..<i + 1) }
          i += 1
        }
      case .string(let multiline)?:
        let nested = stack.count > 2
        if bytes[i] == backslash, at(i + 1) == UInt8(ascii: "(") {
          blank(i..<i + 2)
          stack.append(.code(interpolation: 1))
          i += 2
        } else if bytes[i] == backslash {
          blank(i..<i + 2)
          i += 2
        } else if multiline, isTripleQuote(i) {
          if nested { blank(i..<i + 3) }
          stack.removeLast()
          i += 3
        } else if !multiline, bytes[i] == quote {
          if nested { blank(i..<i + 1) }
          stack.removeLast()
          i += 1
        } else {
          blank(i..<i + 1)
          i += 1
        }
      case nil:
        i = bytes.count
      }
    }
    return (out, unsupported)
  }
}
