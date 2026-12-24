// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "desktop",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
    .package(path: "../.nitro/macos/native/app-foliodaemon"),
  ],
  targets: [
    .executableTarget(
      name: "desktop",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
        .product(name: "FolioDaemon", package: "app-foliodaemon"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
