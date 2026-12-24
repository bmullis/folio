// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "desktop",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
  ],
  targets: [
    .executableTarget(
      name: "desktop",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
