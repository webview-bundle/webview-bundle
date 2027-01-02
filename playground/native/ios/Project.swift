import ProjectDescription

let project = Project(
    name: "Webview Bundle Playground",
    packages: [
        .local(path: "../../../packages/ios")
    ],
    targets: [
        .target(
            name: "WebviewBundlePlayground",
            destinations: .iOS,
            product: .app,
            bundleId: "dev.wvb.playground.ios",
            deploymentTargets: .iOS("16.0"),
            infoPlist: .extendingDefault(
                with: [
                    "UILaunchScreen": [
                        "UIColorName": "",
                        "UIImageName": "",
                    ],
                ]
            ),
            resources: [
                .folderReference(path: "bundles"),
                "remote.json",
            ],
            buildableFolders: [
                "WebviewBundlePlayground/Sources",
                "WebviewBundlePlayground/Resources",
            ],
            dependencies: [
                .package(product: "WebviewBundle")
            ]
        ),
        .target(
            name: "WebviewBundlePlaygroundTests",
            destinations: .iOS,
            product: .unitTests,
            bundleId: "dev.wvb.playground.ios.tests",
            infoPlist: .default,
            buildableFolders: [
                "WebviewBundlePlayground/Tests"
            ],
            dependencies: [.target(name: "WebviewBundlePlayground")]
        ),
    ]
)
