import SwiftUI

@main
struct TestApp: App {
    var body: some Scene {
        WindowGroup {
            if CommandLine.arguments.contains("-wvbRangeTest") || CommandLine.arguments.contains("-wvbBench") {
                RangeWebView()
            } else {
                ContentView()
            }
        }
    }
}
