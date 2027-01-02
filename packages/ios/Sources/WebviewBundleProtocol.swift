import Foundation

/// Binds a URL scheme handled inside a `WKWebView` to a WebviewBundle request
/// handler.
///
/// The bundle name is resolved from the first label of the request host, e.g.
/// `app://app.wvb/index.html` -> bundle `"app"`.
///
/// `WKWebView` only allows scheme handlers for non-reserved schemes, so use a
/// custom scheme (not `http`/`https`).
public enum WebviewBundleProtocol: Sendable {
  /// Serves entries from the WebviewBundle source.
  ///
  /// - Parameters:
  ///   - partSize: The approximate size of the parts a response body is streamed in
  ///     (default: 1 MiB).
  ///   - maxRangeLength: The most bytes a response to a range request holds
  ///     (default: ``defaultMaxRangeLength``). Pass `nil` for no limit, which lets a
  ///     range of a whole large file pile up in the web view's memory, as
  ///     `WKURLSchemeTask` has no backpressure.
  case bundle(
    scheme: String,
    partSize: UInt64? = nil,
    maxRangeLength: UInt64? = WebviewBundleProtocol.defaultMaxRangeLength
  )

  /// Proxies requests to local HTTP servers.
  ///
  /// `hosts` maps a virtual host to a local base URL. Unlike
  /// ``bundle(scheme:partSize:maxRangeLength:)``, whose bundle name is the *first
  /// label* of the host, a `hosts` key is matched against the **entire** request
  /// URL host.
  case local(scheme: String, hosts: [String: String])

  /// The default `maxRangeLength` of ``bundle(scheme:partSize:maxRangeLength:)``:
  /// 1000 KiB.
  public static let defaultMaxRangeLength: UInt64 = 1000 * 1024

  /// The URL scheme this protocol handles.
  public var scheme: String {
    switch self {
    case .bundle(let scheme, _, _): return scheme
    case .local(let scheme, _): return scheme
    }
  }

  func makeRequestHandler(source: Source) -> any WebviewBundleRequestHandler {
    switch self {
    case .bundle(_, let partSize, let maxRangeLength):
      return BundleProtocolHandler(
        source: source,
        options: BundleProtocolOptions(partSize: partSize, maxRangeLength: maxRangeLength)
      )
    case .local(_, let hosts):
      return ProxyProtocolHandler(hosts: hosts)
    }
  }
}
