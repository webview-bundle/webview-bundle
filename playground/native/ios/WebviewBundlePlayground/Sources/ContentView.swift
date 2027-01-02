import SwiftUI
import WebKit
import WebviewBundle

private struct RemoteInfo: Decodable {
    let baseUrl: String
}

private struct BundleWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        do {
            guard let url = Bundle.main.url(forResource: "remote", withExtension: "json") else {
                fatalError("remote.json is missing. Run the \"wvb:builtin\" script first.")
            }
            let remote = try JSONDecoder().decode(RemoteInfo.self, from: Data(contentsOf: url))
            let wvb = try WebviewBundle.configure(
                WebviewBundleConfig(
                    // WebKit does not allow to handle the "https" scheme.
                    protocols: [.bundle(scheme: "app")],
                    updater: WebviewBundleUpdaterConfig(
                        remote: WebviewBundleRemoteConfig(baseUrl: remote.baseUrl)
                    ),
                    onError: { error in
                        print("webview bundle error: \(error)")
                    }
                )
            )
            let webView = wvb.makeWebView()
            if #available(iOS 16.4, *) {
                webView.isInspectable = true
            }
            webView.load(URLRequest(url: URL(string: "app://basic.wvb/")!))
            return webView
        } catch {
            fatalError("Failed to configure webview bundle: \(error)")
        }
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}
}

struct ContentView: View {
    var body: some View {
        BundleWebView()
    }
}
