import Foundation
import SwiftUI
import WebKit
import WebviewBundle

@MainActor
private final class WebViewModel: NSObject, ObservableObject, WKNavigationDelegate {
    let webView: WKWebView
    private var wvb: WebviewBundle?
    
    override init() {
        do {
            let wvb = try WebviewBundle.configure(
                WebviewBundleConfig(
                    protocols: [.bundle(scheme: "testapp")],
                    onError: { error in
                        print("webview bundle error: \(error)")
                    }
                )
            )
            self.wvb = wvb
            
            let webViewConfig = WKWebViewConfiguration()
            wvb.install(on: webViewConfig)
            self.webView = WKWebView(frame: .zero, configuration: webViewConfig)
        } catch {
            self.wvb = nil
            self.webView = WKWebView()
            print("configure error: \(error)")
        }
        
        super.init()
        webView.navigationDelegate = self
        
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
    }
    
    func load(url: URL) {
        guard wvb != nil else { return }
        webView.load(URLRequest(url: url))
    }
}

private struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> some UIView {
        webView
    }
    func updateUIView(_ uiView: UIViewType, context: Context) {
    }
}

struct ContentView: View {
    @StateObject private var model = WebViewModel()
    
    var body: some View {
        VStack(spacing: 0) {
            WebViewContainer(webView: model.webView)
        }
        .onAppear {
            let url = URL(string: "testapp://testapp.wvb")!;
            model.load(url: url)
        }
    }
}
