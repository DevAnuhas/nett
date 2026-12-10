import CoreGraphics
import SwiftUI
import Testing

@testable import NettKit

/// SwiftUI views rendered off-screen with `ImageRenderer` on macOS, read back as sRGB pixels.
///
/// Only views SwiftUI draws itself render; platform controls (the `ProgressView` spinner on macOS)
/// come out as a placeholder of the same size. The primary button and its label are SwiftUI
/// shapes, text and symbols, so these checks cover the component's geometry and colour on macOS.
/// Native iOS visuals and interaction require an iOS runtime. macOS ignores `dynamicTypeSize`.
@MainActor
struct Rendered {
  /// Pixels per point. 4 makes sizes comparable to a quarter point.
  static let scale: CGFloat = 4

  let width: Int
  let height: Int
  private let bytes: [UInt8]

  /// Renders `view` at its ideal size, or at `width` points wide.
  init(_ view: some View, scheme: ColorScheme = .light, width proposedWidth: CGFloat? = nil) throws {
    let renderer = ImageRenderer(content: view.environment(\.colorScheme, scheme))
    renderer.scale = Self.scale
    renderer.proposedSize = ProposedViewSize(width: proposedWidth, height: nil)
    let image = try #require(renderer.cgImage, "ImageRenderer produced no image")
    let (width, height) = (image.width, image.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
    try bytes.withUnsafeMutableBytes { buffer in
      let context = try #require(
        CGContext(
          data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
          space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    self.width = width
    self.height = height
    self.bytes = bytes
  }

  /// The size in points (to a quarter point).
  var size: CGSize { CGSize(width: CGFloat(width) / Self.scale, height: CGFloat(height) / Self.scale) }

  /// The opaque colour at a point (`0xRRGGBB`), or nil where the pixel is not fully opaque.
  func color(atPoint x: CGFloat, _ y: CGFloat) -> UInt32? {
    pixel(Int(x * Self.scale), Int(y * Self.scale))
  }

  /// Every fully opaque colour and how many pixels have it.
  var opaqueColors: [UInt32: Int] {
    var counts: [UInt32: Int] = [:]
    for y in 0..<height {
      for x in 0..<width {
        if let color = pixel(x, y) { counts[color, default: 0] += 1 }
      }
    }
    return counts
  }

  /// The colour most pixels have.
  var dominantColor: UInt32? { opaqueColors.max { $0.value < $1.value }?.key }

  /// Whether some opaque pixel is within `tolerance` per channel of `color`.
  func contains(_ color: UInt32, tolerance: UInt32 = 2) -> Bool {
    opaqueColors.keys.contains { Rendered.close($0, color, tolerance: tolerance) }
  }

  static func close(_ a: UInt32, _ b: UInt32, tolerance: UInt32 = 2) -> Bool {
    [16, 8, 0].allSatisfy { shift in
      let (ca, cb) = ((a >> shift) & 0xFF, (b >> shift) & 0xFF)
      return max(ca, cb) - min(ca, cb) <= tolerance
    }
  }

  /// The lines of dark ink, top to bottom, in points: each band of pixel rows holding a pixel darker
  /// than mid-grey (text drawn dark on a light ground), and how far right its ink reaches.
  func darkLines() -> [(top: CGFloat, bottom: CGFloat, right: CGFloat)] {
    var lines: [(top: Int, bottom: Int, right: Int)] = []
    for y in 0..<height {
      var right = -1
      for x in 0..<width {
        let i = (y * width + x) * 4
        if bytes[i + 3] > 0, max(bytes[i], bytes[i + 1], bytes[i + 2]) < 128 { right = x }
      }
      guard right >= 0 else { continue }
      if let last = lines.last, last.bottom == y - 1 {
        lines[lines.count - 1] = (last.top, y, max(last.right, right))
      } else {
        lines.append((y, y, right))
      }
    }
    return lines.map {
      (CGFloat($0.top) / Self.scale, CGFloat($0.bottom + 1) / Self.scale, CGFloat($0.right + 1) / Self.scale)
    }
  }

  private func pixel(_ x: Int, _ y: Int) -> UInt32? {
    guard (0..<width).contains(x), (0..<height).contains(y) else { return nil }
    let i = (y * width + x) * 4
    guard bytes[i + 3] == 255 else { return nil }
    return UInt32(bytes[i]) << 16 | UInt32(bytes[i + 1]) << 8 | UInt32(bytes[i + 2])
  }
}

extension Color {
  /// An opaque sRGB colour from `0xRRGGBB` (test code only; the app reads colour sets).
  init(rgb hex: UInt32) {
    self.init(
      .sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255)
  }
}

func hex(_ value: UInt32?) -> String {
  value.map { "#" + String(format: "%06X", $0) } ?? "transparent"
}
