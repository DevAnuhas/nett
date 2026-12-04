import CoreGraphics
import Foundation
import ImageIO
import SwiftUI
import Testing
import UniformTypeIdentifiers

/// Review renders: when `NETT_RENDER_DIR` is set (e.g. `apps/ios/build/renders`, gitignored), a
/// render test also writes what it drew as a PNG there, for a person to look at. Without it, tests
/// write nothing. Only SwiftUI's own drawing comes out (see `Rendered`): Liquid Glass and other
/// platform materials draw nothing on macOS, so a render shows them as the stand-ins the test drew.
@MainActor
enum RenderArchive {
  static var directory: URL? {
    guard let path = ProcessInfo.processInfo.environment["NETT_RENDER_DIR"], !path.isEmpty else { return nil }
    return URL(fileURLWithPath: path, isDirectory: true)
  }

  /// Writes `view` as `<name>.png` (3x) when `NETT_RENDER_DIR` is set.
  static func save(_ view: some View, name: String, scheme: ColorScheme, width: CGFloat? = nil) throws {
    guard let directory else { return }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let renderer = ImageRenderer(content: view.environment(\.colorScheme, scheme))
    renderer.scale = 3
    renderer.proposedSize = ProposedViewSize(width: width, height: nil)
    let image = try #require(renderer.cgImage, "ImageRenderer produced no image for \(name)")
    let url = directory.appendingPathComponent("\(name).png")
    let destination = try #require(
      CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, nil)
    #expect(CGImageDestinationFinalize(destination), "could not write \(url.path)")
  }
}

extension Rendered {
  /// Whether an opaque pixel close to `color` lies inside `rect` (points).
  func contains(_ color: UInt32, in rect: CGRect, tolerance: UInt32 = 24) -> Bool {
    !points(of: color, in: rect, tolerance: tolerance).isEmpty
  }

  /// Whether every pixel inside `rect` is opaque and close to `color` (nothing else drawn there).
  func isAll(_ color: UInt32, in rect: CGRect, tolerance: UInt32 = 2) -> Bool {
    let step = 1 / Self.scale
    var y = rect.minY + step / 2
    while y < rect.maxY {
      var x = rect.minX + step / 2
      while x < rect.maxX {
        guard let pixel = self.color(atPoint: x, y), Rendered.close(pixel, color, tolerance: tolerance) else { return false }
        x += step
      }
      y += step
    }
    return true
  }

  /// The points (pixel centres, in points) inside `rect` whose colour is close to `color`.
  func points(of color: UInt32, in rect: CGRect, tolerance: UInt32 = 24) -> [CGPoint] {
    let step = 1 / Self.scale
    var found: [CGPoint] = []
    var y = rect.minY + step / 2
    while y < rect.maxY {
      var x = rect.minX + step / 2
      while x < rect.maxX {
        if let pixel = self.color(atPoint: x, y), Rendered.close(pixel, color, tolerance: tolerance) {
          found.append(CGPoint(x: x, y: y))
        }
        x += step
      }
      y += step
    }
    return found
  }
}
