// swift-tools-version: 6.1
// The swift-tools-version declares the minimum version of Swift required to build this package.

import PackageDescription

let package = Package(
  name: "WebviewBundle",
  platforms: [.macOS(.v12), .iOS(.v16)],
  products: [
    .library(
      name: "WebviewBundle",
      targets: ["WebviewBundle"]
    )
  ],
  dependencies: [
    .package(url: "https://github.com/swiftlang/swift-docc-plugin", from: "1.0.0"),
  ],
  targets: [
    .binaryTarget(name: "WebviewBundleFFI", path: "WebviewBundleFFI.xcframework"),
    .target(
      name: "WebviewBundle",
      dependencies: [.target(name: "WebviewBundleFFI")],
      path: "Sources",
      linkerSettings: [
        .linkedFramework("SystemConfiguration"),
        .linkedFramework("Security"),
        .linkedFramework("CoreFoundation"),
      ]
    ),
    .testTarget(
      name: "WebviewBundleTests",
      dependencies: [.target(name: "WebviewBundle")]
    ),
  ],
  // The whole package is compiled in the Swift 5 language mode: the
  // uniffi-generated bindings (WebviewBundleLibrary.swift) are not Swift 6
  // strict-concurrency clean (async callback-interface scaffolding).
  swiftLanguageModes: [.v5]
)
