import ProjectDescription

let project = Project(
    name: "TestApp",
    packages: [
        .local(path: ".."),
    ],
    targets: [
        .target(
            name: "TestApp",
            destinations: .iOS,
            product: .app,
            bundleId: "dev.wvb.testapp",
            deploymentTargets: .iOS("15.0"),
            infoPlist: .extendingDefault(with: [
                "UILaunchScreen": .dictionary([:]),
            ]),
            sources: ["TestApp/**/*.swift"],
            resources: [
                "TestApp/Assets.xcassets",
                .folderReference(path: "./assets"),
                // The media fixture shared with the desktop e2e suites (`RangeWebView`).
                .folderReference(path: "../../../core/tests/fixtures/media"),
            ],
            dependencies: [
                .package(product: "WebViewBundleLibrary"),
            ],
            settings: .settings(base: [
                "SWIFT_VERSION": "5.0",
            ])
        ),
    ]
)
