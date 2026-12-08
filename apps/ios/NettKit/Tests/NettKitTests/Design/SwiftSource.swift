import Foundation
import Testing

/// A Swift file with its comments and string literals blanked out, for scanning code structure, and
/// the places of its string literals, for scanning what the app says.
///
/// `code` has the same length and line breaks as the text: comments, the contents of string
/// literals (interpolations included) and of regex literals become spaces, the quotes stay. So a
/// rule that searches `code` sees only code ("`.borderedProminent`" in a comment or a label does not
/// count), and brackets can be matched without strings throwing the count off. Plain, multi-line
/// and raw strings (`#"..."#`, `##"""..."""##`) are all read; so are regex literals (`/.../`,
/// `#/.../#`), which are neither code nor text.
///
/// `literals` are the byte ranges of every string literal's characters as written (escapes
/// unexpanded), split around interpolations: `"Save \(n) to Nett"` is `Save ` and ` to Nett`.
struct SwiftSource {
  let path: String
  let original: [UInt8]
  let code: [UInt8]
  let literals: [Range<Int>]

  init(path: String, text: String) {
    self.path = path
    original = Array(text.utf8)
    (code, literals) = Self.mask(original)
  }

  /// A literal's characters as written in the file.
  func literal(_ range: Range<Int>) -> String { String(decoding: original[range], as: UTF8.self) }

  /// Every `.swift` file under `folders` (relative to `apps/ios`), with its path relative to
  /// `apps/ios`, sorted by path.
  static func files(in folders: [String]) throws -> [SwiftSource] {
    let ios = KitRepo.url("apps/ios").standardizedFileURL
    var sources: [SwiftSource] = []
    for folder in folders {
      let files = try #require(FileManager.default.enumerator(at: ios.appendingPathComponent(folder), includingPropertiesForKeys: nil))
      for case let url as URL in files where url.pathExtension == "swift" {
        let relative = String(url.standardizedFileURL.path.dropFirst(ios.path.count + 1))
        sources.append(SwiftSource(path: relative, text: try String(contentsOf: url, encoding: .utf8)))
      }
    }
    return sources.sorted { $0.path < $1.path }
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

  /// The text of a 1-based line as written.
  func originalLine(_ line: Int) -> String {
    let lines = original.split(separator: UInt8(ascii: "\n"), omittingEmptySubsequences: false)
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
    /// Byte offset of `Button` in the file.
    let offset: Int
    let call: String
    let modifiers: String
  }

  /// Every `Button(` / `Button {` in the file (not `PrimaryButton`, not `ButtonStyle`).
  var buttonCalls: [ButtonCall] {
    matches(#"(?<![A-Za-z0-9_.])Button(?=\s*[({])"#).map { match in
      let callEnd = skipCall(from: match.upperBound)
      let chainEnd = skipModifiers(from: callEnd)
      return ButtonCall(
        line: line(at: match.lowerBound), offset: match.lowerBound, call: text(match.lowerBound..<callEnd),
        modifiers: text(callEnd..<chainEnd))
    }
  }

  /// The byte ranges of every call matching `pattern` with its arguments and closures, e.g. every
  /// `.confirmationDialog(...) { ... }`: what is written inside it.
  func spans(of pattern: String) -> [Range<Int>] {
    matches(pattern).map { $0.lowerBound..<skipCall(from: $0.upperBound) }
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
    /// A string literal: `hashes` is its raw delimiter's `#` count (0 for `"..."`), `start` where its
    /// current run of characters began (after the opening quote or the last interpolation).
    case string(multiline: Bool, hashes: Int, start: Int)
  }

  /// Bytes after which a `/` starts a regex literal rather than dividing.
  private static let beforeRegex = Set("(,=:[{!&|?;".utf8)

  /// Blanks comments, string contents and regex contents, and finds the literals (see the type's
  /// comment).
  static func mask(_ bytes: [UInt8]) -> (code: [UInt8], literals: [Range<Int>]) {
    let (space, tab, newline, quote, slash, star, backslash, hash) = (
      UInt8(ascii: " "), UInt8(ascii: "\t"), UInt8(ascii: "\n"), UInt8(ascii: "\""), UInt8(ascii: "/"),
      UInt8(ascii: "*"), UInt8(ascii: "\\"), UInt8(ascii: "#")
    )
    let (openParen, closeParen) = (UInt8(ascii: "("), UInt8(ascii: ")"))
    var out = bytes
    var literals: [Range<Int>] = []
    var stack: [Context] = [.code(interpolation: nil)]
    /// The last code byte that is not white space: decides whether a `/` starts a regex.
    var previous: UInt8?
    var i = 0
    func at(_ offset: Int) -> UInt8? { offset < bytes.count ? bytes[offset] : nil }
    func blank(_ range: Range<Int>) {
      for j in range where j < bytes.count && bytes[j] != newline { out[j] = space }
    }
    func count(_ byte: UInt8, from offset: Int) -> Int {
      var n = 0
      while at(offset + n) == byte { n += 1 }
      return n
    }
    func isTripleQuote(_ offset: Int) -> Bool { count(quote, from: offset) >= 3 }
    func addLiteral(_ range: Range<Int>) { if !range.isEmpty { literals.append(range) } }

    /// At a string's opening delimiter (`"`, `"""`, `#"`, `##"""`, ...): its `#` count, whether it
    /// spans lines, and the delimiter's length.
    func opening(at offset: Int) -> (hashes: Int, multiline: Bool, length: Int)? {
      let hashes = count(hash, from: offset)
      guard at(offset + hashes) == quote else { return nil }
      return isTripleQuote(offset + hashes) ? (hashes, true, hashes + 3) : (hashes, false, hashes + 1)
    }

    /// At a string's closing delimiter: its length.
    func closing(at offset: Int, multiline: Bool, hashes: Int) -> Int? {
      let quotes = multiline ? 3 : 1
      guard multiline ? isTripleQuote(offset) : at(offset) == quote else { return nil }
      return count(hash, from: offset + quotes) >= hashes ? quotes + hashes : nil
    }

    /// At a regex literal: the `#` count of its delimiter and the offset after it. `#/.../#` may span
    /// lines; a bare `/.../` stays on one line, starts where an expression can (not after a value,
    /// where `/` divides) and not with white space.
    func regex(at offset: Int) -> (hashes: Int, end: Int)? {
      let hashes = count(hash, from: offset)
      guard at(offset + hashes) == slash else { return nil }
      var j = offset + hashes + 1
      if hashes > 0 {
        while j < bytes.count {
          if bytes[j] == slash, count(hash, from: j + 1) >= hashes { return (hashes, j + 1 + hashes) }
          j += 1
        }
        return nil
      }
      guard let first = at(j), ![slash, star, space, tab, newline, UInt8(ascii: "=")].contains(first),
        previous.map(beforeRegex.contains) ?? true
      else { return nil }
      while j < bytes.count, bytes[j] != newline {
        if bytes[j] == backslash {
          j += 2
        } else if bytes[j] == slash {
          return (0, j + 1)
        } else {
          j += 1
        }
      }
      return nil
    }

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
        } else if let open = opening(at: i) {
          if inString { blank(i..<i + open.length) }
          stack.append(.string(multiline: open.multiline, hashes: open.hashes, start: i + open.length))
          i += open.length
        } else if let literal = regex(at: i) {
          // The delimiters stay (as quotes do); a regex inside an interpolation goes entirely.
          let delimiter = literal.hashes + 1
          blank(inString ? i..<literal.end : i + delimiter..<literal.end - delimiter)
          previous = slash
          i = literal.end
        } else if let depth = interpolation, bytes[i] == openParen {
          stack[stack.count - 1] = .code(interpolation: depth + 1)
          blank(i..<i + 1)
          previous = openParen
          i += 1
        } else if let depth = interpolation, bytes[i] == closeParen {
          blank(i..<i + 1)
          if depth > 1 {
            stack[stack.count - 1] = .code(interpolation: depth - 1)
            previous = closeParen
          } else {
            stack.removeLast()
            if case .string(let multiline, let hashes, _)? = stack.last {
              stack[stack.count - 1] = .string(multiline: multiline, hashes: hashes, start: i + 1)
            }
          }
          i += 1
        } else {
          if inString { blank(i..<i + 1) }
          if ![space, tab, newline].contains(bytes[i]) { previous = bytes[i] }
          i += 1
        }
      case .string(let multiline, let hashes, let start)?:
        let nested = stack.count > 2
        // An escape is a backslash followed by the delimiter's `#`s: `\n`, or `\#n` in `#"..."#`. In a
        // raw string a backslash without them is an ordinary character.
        let escape = bytes[i] == backslash && count(hash, from: i + 1) >= hashes
        if escape, at(i + 1 + hashes) == openParen {
          addLiteral(start..<i)
          blank(i..<i + hashes + 2)
          stack.append(.code(interpolation: 1))
          i += hashes + 2
        } else if escape {
          blank(i..<i + hashes + 2)
          i += hashes + 2
        } else if let length = closing(at: i, multiline: multiline, hashes: hashes) {
          addLiteral(start..<i)
          if nested { blank(i..<i + length) }
          stack.removeLast()
          previous = quote
          i += length
        } else {
          blank(i..<i + 1)
          i += 1
        }
      case nil:
        i = bytes.count
      }
    }
    return (out, literals)
  }
}
