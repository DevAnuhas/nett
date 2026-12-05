import Foundation

/// A typed confirmation, by the rule the web and the server share
/// (`packages/core/src/typed-phrase.ts`): case and spacing are forgiven, since phone keyboards
/// capitalise the first letter and add a space after autocomplete; the words themselves must
/// match. The server checks it again the same way. Pure.
public enum TypedPhrase {
  public static func matches(_ typed: String, _ phrase: String) -> Bool {
    let wanted = normalise(phrase)
    return !wanted.isEmpty && normalise(typed) == wanted
  }

  /// Trimmed, every run of whitespace one space, lower case (English rules).
  static func normalise(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased(with: Locale(identifier: "en"))
  }
}
