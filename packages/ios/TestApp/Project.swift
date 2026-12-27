import ProjectDescription

let project = Project(
    name: "TestApp",
    packages: [
        .local(path: "..")
    ],
    targets: [
        .target(
            name: "TestApp",
            destinations: .iOS,
            product: .app,
            bundleId: "dev.wvb.ios.testapp",
            deploymentTargets: .iOS("16.0"),
            infoPlist: .extendingDefault(with: [
                "UILaunchScreen": .dictionary([:])
            ]),
            sources: ["Sources/**/*.swift"],
            resources: [
                .folderReference(path: "bundles")
            ],
            dependencies: [
                .package(product: "WebviewBundle")
            ]
        )
    ]
)
