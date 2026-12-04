import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import NettKit

@Suite("Receipt: re-encoding photos to JPEG within the upload budget")
struct ReceiptEncoderTests {
  @Test("a photo comes out as a JPEG within 2 MB")
  func jpegWithinBudget() throws {
    let png = try TestImage.encoded(TestImage.noise(width: 1_600, height: 1_200), as: .png)
    let encoded = try ReceiptEncoder.encode(png)
    #expect(encoded.data.starts(with: [0xFF, 0xD8, 0xFF]))
    #expect(encoded.data.count <= ReceiptEncoder.maxBytes)
    #expect(encoded.mimeType == "image/jpeg")
    #expect(encoded.fileName == "receipt.jpg")
    #expect(try TestImage.pixelSize(encoded.data) == .init(width: 1_600, height: 1_200))
  }

  @Test("the budget is 2 MB, under the server's 5 MB file limit")
  func budget() {
    #expect(ReceiptEncoder.maxBytes == 2_000_000)
    #expect(ReceiptEncoder.maxBytes < ReceiptUpload.maxFileBytes)
  }

  @Test("a small photo keeps its size (never upscaled)")
  func noUpscale() throws {
    let jpeg = try TestImage.encoded(TestImage.solid(width: 400, height: 300), as: .jpeg)
    let encoded = try ReceiptEncoder.encode(jpeg)
    #expect(encoded.pixelWidth == 400 && encoded.pixelHeight == 300)
  }

  @Test("the long edge is capped")
  func longEdgeCapped() throws {
    let png = try TestImage.encoded(TestImage.solid(width: 4_000, height: 200), as: .png)
    let encoded = try ReceiptEncoder.encode(png)
    #expect(encoded.pixelWidth == ReceiptEncoder.maxLongEdge)
    #expect(encoded.pixelHeight == 150)
    #expect(try TestImage.pixelSize(encoded.data) == .init(width: 3_000, height: 150))
  }

  @Test("the camera's orientation is applied to the pixels")
  func orientationApplied() throws {
    // EXIF orientation 6: the sensor image is landscape, shown rotated 90° clockwise (portrait).
    let jpeg = try TestImage.encoded(
      TestImage.solid(width: 200, height: 100), as: .jpeg,
      properties: [kCGImagePropertyOrientation: 6])
    let encoded = try ReceiptEncoder.encode(jpeg)
    #expect(encoded.pixelWidth == 100 && encoded.pixelHeight == 200)
    let properties = try TestImage.properties(encoded.data)
    let orientation = properties[kCGImagePropertyOrientation] as? Int
    #expect(orientation == nil || orientation == 1)
  }

  @Test("location and camera metadata are not uploaded")
  func metadataStripped() throws {
    let gps: [CFString: Any] = [
      kCGImagePropertyGPSLatitude: 6.9, kCGImagePropertyGPSLatitudeRef: "N",
      kCGImagePropertyGPSLongitude: 79.8, kCGImagePropertyGPSLongitudeRef: "E",
    ]
    let exif: [CFString: Any] = [kCGImagePropertyExifUserComment: "synthetic test photo"]
    let jpeg = try TestImage.encoded(
      TestImage.solid(width: 300, height: 300), as: .jpeg,
      properties: [kCGImagePropertyGPSDictionary: gps, kCGImagePropertyExifDictionary: exif])
    #expect(try TestImage.properties(jpeg)[kCGImagePropertyGPSDictionary] != nil)
    let encoded = try ReceiptEncoder.encode(jpeg)
    let properties = try TestImage.properties(encoded.data)
    #expect(properties[kCGImagePropertyGPSDictionary] == nil)
    let encodedExif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
    #expect(encodedExif?[kCGImagePropertyExifUserComment] == nil)
  }

  @Test("a photo over the budget is compressed harder, then made smaller, until it fits")
  func shrinksToFit() throws {
    let png = try TestImage.encoded(TestImage.noise(width: 1_200, height: 1_200), as: .png)
    let source = try #require(CGImageSourceCreateWithData(png as CFData, nil))
    let fullSize = try #require(ReceiptEncoder.upright(source, longEdge: 1_200))
    let lowestQuality = try #require(ReceiptEncoder.qualities.last)
    // Just under the smallest full-size JPEG: only a smaller image fits.
    let budget = try #require(ReceiptEncoder.jpeg(fullSize, quality: lowestQuality)).count - 1
    let encoded = try ReceiptEncoder.encode(png, maxBytes: budget)
    #expect(encoded.data.count <= budget)
    #expect(encoded.pixelWidth < 1_200 && encoded.pixelWidth == encoded.pixelHeight)
    #expect(encoded.pixelWidth >= ReceiptEncoder.minLongEdge)
  }

  @Test("a budget nothing fits in is refused instead of uploading a thumbnail")
  func impossibleBudget() throws {
    let png = try TestImage.encoded(TestImage.noise(width: 900, height: 900), as: .png)
    #expect(throws: ReceiptEncoderError.tooLarge) { try ReceiptEncoder.encode(png, maxBytes: 500) }
  }

  @Test("bytes that are not an image are refused", arguments: [Data(), Data("not a photo".utf8)])
  func unreadable(data: Data) {
    #expect(throws: ReceiptEncoderError.unreadable) { try ReceiptEncoder.encode(data) }
  }

  @Test("the errors read as plain words")
  func messages() {
    #expect(ReceiptEncoderError.unreadable.userMessage == "That photo couldn't be read. Try another one.")
    #expect(
      ReceiptEncoderError.tooLarge.userMessage
        == "That photo is too detailed to send. Take it again a little further away.")
  }
}

/// Synthetic images for the encoder tests (no files, no real photos).
enum TestImage {
  struct Size: Equatable {
    var width: Int
    var height: Int
  }

  static func solid(width: Int, height: Int) -> CGImage {
    let context = bitmap(width: width, height: height)
    context.setFillColor(CGColor(red: 0.2, green: 0.6, blue: 0.4, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()!
  }

  /// Deterministic noise (a fixed linear congruential generator): compresses badly, like a photo.
  static func noise(width: Int, height: Int) -> CGImage {
    let context = bitmap(width: width, height: height)
    let pixels = context.data!.bindMemory(to: UInt32.self, capacity: width * height)
    var seed: UInt32 = 0x1234_5678
    for index in 0..<(width * height) {
      seed = seed &* 1_664_525 &+ 1_013_904_223
      pixels[index] = seed | 0xFF00_0000
    }
    return context.makeImage()!
  }

  static func encoded(_ image: CGImage, as type: UTType, properties: [CFString: Any] = [:]) throws -> Data {
    let data = NSMutableData()
    let destination = try #require(CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, image, properties as CFDictionary)
    #expect(CGImageDestinationFinalize(destination))
    return data as Data
  }

  static func properties(_ data: Data) throws -> [CFString: Any] {
    let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
    return try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
  }

  static func pixelSize(_ data: Data) throws -> Size {
    let properties = try properties(data)
    return Size(
      width: try #require(properties[kCGImagePropertyPixelWidth] as? Int),
      height: try #require(properties[kCGImagePropertyPixelHeight] as? Int))
  }

  private static func bitmap(width: Int, height: Int) -> CGContext {
    CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  }
}
