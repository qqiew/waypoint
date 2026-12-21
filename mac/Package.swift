// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "Waypoint",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "Waypoint", path: "Sources/Waypoint")
    ]
)
