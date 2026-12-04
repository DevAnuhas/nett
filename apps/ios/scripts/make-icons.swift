// Renders the iPhone app icon set (AppIcon.appiconset) from the brand mark's geometry.
//
//   swift apps/ios/scripts/make-icons.swift           writes the PNGs + Contents.json
//   swift apps/ios/scripts/make-icons.swift --check   exits 1 when the committed files differ
//
// Geometry is brand/nett-icon.svg (512 viewBox) scaled x2 to 1024. iOS masks the corners itself,
// so the icon is a full-bleed square (brand/nett-icon-1024.png has baked-in rounded corners and
// cannot be used as is). Three appearances (iOS 18+):
//   any     opaque: dark green square, mint disc, two dark bars (no alpha channel, App Store rule)
//   dark    transparent background (the system draws its own), mint disc, bars cut out
//   tinted  grayscale on transparent: white disc, bars cut out (the system applies the tint)
// Placeholder artwork: the owner decides the final icon (docs/ios/DECISIONS-FOR-OWNER.md).
// Uses only CoreGraphics + ImageIO: no tools to install.

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let backgroundHex: UInt32 = 0x0E1A14
let mintHex: UInt32 = 0x86E3A8
// Disc: centre (256, 256) r 150 in the SVG.
let disc = CGRect(x: 212, y: 212, width: 600, height: 600)
// Bars: x 176 w 160 h 30 rx 15 at y 206 and y 276 in the SVG (y-down). The pair is symmetric
// about the centre, so the y-up CoreGraphics rects are the same two rects.
let bars = [
  CGRect(x: 352, y: 412, width: 320, height: 60),
  CGRect(x: 352, y: 552, width: 320, height: 60),
]
let barRadius: CGFloat = 30

enum Variant: CaseIterable {
  case any, dark, tinted

  var fileName: String {
    switch self {
    case .any: "AppIcon-1024.png"
    case .dark: "AppIcon-1024-dark.png"
    case .tinted: "AppIcon-1024-tinted.png"
    }
  }

  var appearance: String? {
    switch self {
    case .any: nil
    case .dark: "dark"
    case .tinted: "tinted"
    }
  }
}

func rgb(_ hex: UInt32) -> CGColor {
  CGColor(
    srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
    green: CGFloat((hex >> 8) & 0xFF) / 255,
    blue: CGFloat(hex & 0xFF) / 255,
    alpha: 1
  )
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("make-icons: \(message)\n".utf8))
  exit(1)
}

func context(for variant: Variant) -> CGContext {
  let made: CGContext?
  switch variant {
  case .any:
    made = CGContext(
      data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    )
  case .dark:
    made = CGContext(
      data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
  case .tinted:
    made = CGContext(
      data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.genericGrayGamma2_2)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
  }
  guard let made else { fail("cannot create a bitmap context for \(variant)") }
  return made
}

func render(_ variant: Variant) -> Data {
  let ctx = context(for: variant)
  let full = CGRect(x: 0, y: 0, width: size, height: size)
  ctx.clear(full)
  if variant == .any {
    ctx.setFillColor(rgb(backgroundHex))
    ctx.fill(full)
  }
  ctx.setFillColor(variant == .tinted ? CGColor(gray: 1, alpha: 1) : rgb(mintHex))
  ctx.fillEllipse(in: disc)
  for bar in bars {
    let path = CGPath(roundedRect: bar, cornerWidth: barRadius, cornerHeight: barRadius, transform: nil)
    ctx.addPath(path)
  }
  if variant == .any {
    ctx.setFillColor(rgb(backgroundHex))
    ctx.fillPath()
  } else {
    // Cut the bars out of the disc so the system background shows through.
    ctx.setBlendMode(.clear)
    ctx.fillPath()
  }
  guard let image = ctx.makeImage() else { fail("cannot render \(variant)") }
  let data = NSMutableData()
  guard
    let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
  else { fail("cannot create a PNG encoder") }
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else { fail("cannot encode \(variant)") }
  return data as Data
}

func contentsJSON() -> Data {
  let images: [[String: Any]] = Variant.allCases.map { variant in
    var image: [String: Any] = [
      "filename": variant.fileName, "idiom": "universal", "platform": "ios", "size": "1024x1024",
    ]
    if let value = variant.appearance {
      image["appearances"] = [["appearance": "luminosity", "value": value]]
    }
    return image
  }
  let contents: [String: Any] = ["images": images, "info": ["author": "xcode", "version": 1]]
  guard
    let data = try? JSONSerialization.data(withJSONObject: contents, options: [.prettyPrinted, .sortedKeys])
  else { fail("cannot encode Contents.json") }
  return data
}

/// PNGs compare byte for byte; Contents.json compares as JSON (the repo formatter owns its layout).
func matches(name: String, expected: Data) -> Bool {
  guard let actual = try? Data(contentsOf: iconSet.appending(path: name)) else { return false }
  guard name.hasSuffix(".json") else { return actual == expected }
  let parse = { (data: Data) in try? JSONSerialization.jsonObject(with: data) as? NSDictionary }
  guard let lhs = parse(actual), let rhs = parse(expected) else { return false }
  return lhs == rhs
}

let scriptURL = URL(fileURLWithPath: #filePath).standardizedFileURL
let iconSet = scriptURL
  .deletingLastPathComponent()
  .deletingLastPathComponent()
  .appending(path: "Nett/Resources/Assets.xcassets/AppIcon.appiconset")
let check = CommandLine.arguments.dropFirst().contains("--check")

var outputs: [(String, Data)] = Variant.allCases.map { ($0.fileName, render($0)) }
outputs.append(("Contents.json", contentsJSON()))

if check {
  var drift: [String] = []
  for (name, data) in outputs where !matches(name: name, expected: data) {
    drift.append(name)
  }
  if !drift.isEmpty {
    fail("AppIcon drifted (\(drift.joined(separator: ", "))): run swift apps/ios/scripts/make-icons.swift")
  }
  print("make-icons: AppIcon matches the brand geometry")
} else {
  try FileManager.default.createDirectory(at: iconSet, withIntermediateDirectories: true)
  for (name, data) in outputs {
    try data.write(to: iconSet.appending(path: name))
  }
  print("make-icons: wrote \(outputs.count) files to \(iconSet.path) (then: bunx oxfmt apps/ios)")
}
