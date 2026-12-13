import SwiftUI
import WebKit
import WebViewBundleLibrary

/// Plays the shared range test page (`range-test.html`) in a WKWebView served by the bundle
/// protocol, the way `webview-bundle-ios` serves it, and prints the page's results as
/// `RESULT <json>` before exiting. Shown instead of the test runner when launched with
/// `-wvbRangeTest`.
///
/// `-wvbMode <mode>` picks how bodies are sent: `buffered` reads each body in one part (a control
/// for memory use), and `stream` (the default) streams them, read with the blocking
/// `nextBlocking()` off the main thread. A mode containing `async` reads them with the suspending
/// `next()` instead, one containing `256k` streams parts of 256 KiB instead of the default 1 MiB,
/// and one containing `capped` limits a range response to 1000 KiB (e.g. `stream-async-capped`).
/// With `-wvbBench <scenario>`,
/// the benchmark page of the bundle copied to `Documents/bench` is run instead, and the process's
/// peak memory footprint and CPU time are added to its result.
struct RangeWebView: UIViewRepresentable {
    static let mode: String = {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-wvbMode"), i + 1 < args.count else { return "stream" }
        return args[i + 1]
    }()
    static let buffered = mode == "buffered"
    static let async = mode.contains("async")
    static let partSize: UInt64? =
        buffered ? 4 * 1024 * 1024 * 1024 : mode.contains("256k") ? 256 * 1024 : nil
    static let maxRangeLength: UInt64? = mode.contains("capped") ? 1000 * 1024 : nil
    static let bench: String? = {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-wvbBench"), i + 1 < args.count else { return nil }
        return args[i + 1]
    }()

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        do {
            let options = BundleProtocolOptions(
                partSize: Self.partSize, maxRangeLength: Self.maxRangeLength)
            let handler = BundleProtocolHandler(
                source: try Self.bench != nil ? benchSource() : writeMediaSource(), options: options)
            configuration.setURLSchemeHandler(BundleSchemeHandler(handler: handler), forURLScheme: "bundle")
        } catch {
            print("RESULT {\"error\":\"\(error)\"}")
            exit(1)
        }
        configuration.setURLSchemeHandler(ReportSchemeHandler(), forURLScheme: "e2e-report")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        if let bench = Self.bench {
            webView.load(URLRequest(url: URL(string: "bundle://bench.wvb/?scenario=\(bench)&iters=5")!))
        } else {
            webView.load(URLRequest(url: URL(string: "bundle://media.wvb/?report")!))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    private func benchSource() throws -> Source {
        let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("bench")
        return try Source(config: SourceConfig(
            builtinDir: root.appendingPathComponent("builtin").path,
            remoteDir: root.appendingPathComponent("remote").path,
            builtinManifestFilepath: nil,
            remoteManifestFilepath: nil
        ))
    }

    private func writeMediaSource() throws -> Source {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("wvb-range-webview")
        try? FileManager.default.removeItem(at: root)
        let remoteDir = root.appendingPathComponent("remote")
        let bundleDir = remoteDir.appendingPathComponent("media")
        let builtinDir = root.appendingPathComponent("builtin")
        try FileManager.default.createDirectory(at: bundleDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: builtinDir, withIntermediateDirectories: true)
        let manifest = #"{"manifestVersion":1,"bundles":{"media":{"versions":{"1.0.0":{}},"currentVersion":"1.0.0"}}}"#
        try Data(manifest.utf8).write(to: remoteDir.appendingPathComponent("manifest.json"))

        guard let media = Bundle.main.resourceURL?.appendingPathComponent("media") else {
            throw NSError(domain: "RangeWebView", code: 1)
        }
        let page = try Data(contentsOf: media.appendingPathComponent("range-test.html"))
        let video = try Data(contentsOf: media.appendingPathComponent("video.mp4"))
        let builder = BundleBuilder(version: nil)
        _ = try builder.insertEntry(path: "/index.html", data: page, contentType: "text/html", headers: nil)
        _ = try builder.insertEntry(path: "/video.mp4", data: video, contentType: "video/mp4", headers: nil, compression: .no)
        _ = try builder.insertEntry(path: "/video.lz4.mp4", data: video, contentType: "video/mp4", headers: nil, compression: .lz4)
        try writeBundleToBytes(bundle: try builder.build(options: nil))
            .write(to: bundleDir.appendingPathComponent("1.0.0.wvb"))
        return try Source(config: SourceConfig(
            builtinDir: builtinDir.path,
            remoteDir: remoteDir.path,
            builtinManifestFilepath: nil,
            remoteManifestFilepath: nil
        ))
    }
}

/// Serves requests from the bundle protocol, as `webview-bundle-ios`'s scheme handler does.
private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let handler: BundleProtocolHandler
    private var active = Set<ObjectIdentifier>()

    init(handler: BundleProtocolHandler) {
        self.handler = handler
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let id = ObjectIdentifier(urlSchemeTask)
        active.insert(id)
        let request = urlSchemeTask.request
        let url = request.url!
        let headers = request.allHTTPHeaderFields
        let method: HttpMethod = request.httpMethod == "HEAD" ? .head : .get
        let started = Date()
        let range = headers?.first { $0.key.lowercased() == "range" }?.value ?? "nil"
        let log = { (status: UInt16, headers: [String: String]) in
            guard RangeWebView.bench == nil else { return }
            let elapsed = Int(Date().timeIntervalSince(started) * 1000)
            print("request \(url.path) range=\(range) -> \(status) \(headers["content-range"] ?? "") at=\(String(format: "%.3f", started.timeIntervalSince1970)) took=\(elapsed)ms")
        }
        Task { @MainActor in
            do {
                let response = try await handler.handle(method: method, uri: url.absoluteString, headers: headers)
                log(response.status(), response.headers())
                guard active.contains(id) else { return }
                urlSchemeTask.didReceive(HTTPURLResponse(
                    url: url, statusCode: Int(response.status()), httpVersion: "HTTP/1.1", headerFields: response.headers())!)
                urlSchemeTask.didReceive(response.chunk())
                if !response.isDone() {
                    if RangeWebView.async {
                        while let part = try await response.next() {
                            guard active.contains(id) else { return }
                            urlSchemeTask.didReceive(part)
                        }
                    } else {
                        // The parts are read on a background thread, which `nextBlocking()` may
                        // block, and handed to the task on the main thread.
                        let active = { self.active.contains(id) }
                        let delivered = try await Task.detached {
                            while let part = try response.nextBlocking() {
                                let ok = await MainActor.run {
                                    guard active() else { return false }
                                    urlSchemeTask.didReceive(part)
                                    return true
                                }
                                if !ok { return false }
                            }
                            return true
                        }.value
                        guard delivered else { return }
                    }
                }
                guard active.remove(id) != nil else { return }
                urlSchemeTask.didFinish()
            } catch {
                guard active.remove(id) != nil else { return }
                urlSchemeTask.didFailWithError(error)
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        active.remove(ObjectIdentifier(urlSchemeTask))
    }
}

/// Receives the page's results as the query of an `e2e-report://` navigation.
private final class ReportSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let query = urlSchemeTask.request.url?.query ?? ""
        var result = query.removingPercentEncoding ?? query
        if RangeWebView.bench != nil {
            var usage = rusage()
            getrusage(RUSAGE_SELF, &usage)
            let cpuMs = (Double(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) * 1000
                + Double(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1000)
            let stats = "\"mode\":\"\(RangeWebView.mode)\",\"peakMB\":\(peakFootprintMB()),\"cpuMs\":\(Int(cpuMs))"
            result = String(result.dropLast()) + (result.count > 2 ? "," : "") + stats + "}"
        }
        print("RESULT \(result)")
        fflush(stdout)
        exit(0)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

/// Peak physical memory footprint of the process, in MiB.
private func peakFootprintMB() -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
    }
    guard kr == KERN_SUCCESS else { return -1 }
    return (Double(info.ledger_phys_footprint_peak) / 1024 / 1024 * 10).rounded() / 10
}
