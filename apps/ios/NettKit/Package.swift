// swift-tools-version: 6.2
// NettKit: everything in the iPhone app that is not a view. Runs and tests on macOS with
// `swift test`, no simulator (docs/ios/ARCHITECTURE.md §2, §12). No dependencies.
import PackageDescription

let package = Package(
  name: "NettKit",
  platforms: [.iOS(.v26), .macOS(.v26)],
  products: [.library(name: "NettKit", targets: ["NettKit"])],
  targets: [
    .target(
      name: "NettKit",
      path: "Sources/NettKit",
      swiftSettings: [.treatAllWarnings(as: .error)]
    ),
    .testTarget(
      name: "NettKitTests",
      dependencies: ["NettKit"],
      path: "Tests/NettKitTests",
      resources: [.copy("Fixtures")],
      swiftSettings: [.treatAllWarnings(as: .error)]
    ),
  ],
  swiftLanguageModes: [.v6]
)
