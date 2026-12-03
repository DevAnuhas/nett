import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Why a photo could not be prepared for upload.
public enum ReceiptEncoderError: Error, Equatable, Sendable {
  /// Not an image ImageIO can read.
  case unreadable
  /// Even the smallest allowed size does not fit the budget.
  case tooLarge

  public var userMessage: String {
    switch self {
    case .unreadable: "That photo couldn't be read. Try another one."
    case .tooLarge: "That photo is too detailed to send. Take it again a little further away."
    }
  }
}

/// Re-encodes a receipt photo (HEIC, PNG, JPEG, ...) as a JPEG of at most 2 MB before upload
/// (docs/ios/ARCHITECTURE.md §4.2: the server takes up to 5 MB; the app sends at most 2 MB).
///
/// - The camera's orientation is applied to the pixels, so the receipt is upright everywhere.
/// - No metadata goes with it: location, camera and EXIF stay on the phone.
/// - Never upscaled. The long edge starts at `maxLongEdge`; when the JPEG is over budget the quality
///   steps down, then the image shrinks by a quarter, down to `minLongEdge` (still legible).
public enum ReceiptEncoder {
  public static let maxBytes = 2_000_000
  public static let maxLongEdge = 3_000
  public static let minLongEdge = 600
  static let qualities: [Double] = [0.8, 0.65, 0.5]

  public struct Encoded: Equatable, Sendable {
    public var data: Data
    public var pixelWidth: Int
    public var pixelHeight: Int
    public var mimeType: String { "image/jpeg" }
    public var fileName: String { "receipt.jpg" }
  }

  public static func encode(_ data: Data, maxBytes: Int = maxBytes) throws(ReceiptEncoderError) -> Encoded {
    guard
      !data.isEmpty,
      let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
      CGImageSourceGetCount(source) > 0,
      let longEdge = longEdge(of: source)
    else { throw .unreadable }

    for edge in edges(startingAt: min(longEdge, maxLongEdge)) {
      guard let image = upright(source, longEdge: edge) else { throw .unreadable }
      for quality in qualities {
        guard let jpeg = jpeg(image, quality: quality) else { throw .unreadable }
        if jpeg.count <= maxBytes {
          return Encoded(data: jpeg, pixelWidth: image.width, pixelHeight: image.height)
        }
      }
    }
    throw .tooLarge
  }

  /// `start`, then a quarter smaller each step while above `minLongEdge` (a small original is
  /// tried once, at its own size).
  static func edges(startingAt start: Int) -> [Int] {
    var edges = [start]
    var edge = start
    while edge > minLongEdge {
      edge = max(edge * 3 / 4, minLongEdge)
      edges.append(edge)
    }
    return edges
  }

  /// The longer side as displayed (orientations 5–8 swap width and height; either way the long
  /// edge is the same number).
  private static func longEdge(of source: CGImageSource) -> Int? {
    guard
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0
    else { return nil }
    return max(width, height)
  }

  /// The image with its orientation applied, its long edge at most `longEdge` pixels.
  static func upright(_ source: CGImageSource, longEdge: Int) -> CGImage? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: longEdge,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }

  /// A baseline JPEG with no metadata but the compression quality.
  static func jpeg(_ image: CGImage, quality: Double) -> Data? {
    let output = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(
      destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return output as Data
  }
}
