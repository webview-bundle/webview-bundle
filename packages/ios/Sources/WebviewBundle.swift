import Foundation

#if canImport(WebKit)
  import WebKit
#endif

/// The primary class for integrating webview-bundle with your app.
public final class WebviewBundle {
  public let source: Source
  public let remote: Remote?
  public let updater: Updater?
  public let protocols: [WebviewBundleProtocol]

  #if canImport(WebKit)
    private let schemeHandlers: [(scheme: String, handler: WebviewBundleSchemeHandler)]
  #endif

  /// Schemes WebKit handles natively; registering a handler for one raises an
  /// uncatchable `NSException` in `setURLSchemeHandler`.
  private static let reservedSchemes: Set<String> = [
    "http", "https", "file", "ftp", "ftps", "ws", "wss", "about", "blob", "data", "javascript",
  ]

  public init(
    source: Source,
    protocols: [WebviewBundleProtocol],
    remote: Remote? = nil,
    updater: Updater? = nil,
    onError: (@Sendable (any Swift.Error) -> Void)? = nil
  ) throws {
    var seen = Set<String>()
    for proto in protocols {
      let scheme = proto.scheme
      guard !scheme.isEmpty else { throw WebviewBundleConfigError.emptyScheme }
      // URL schemes are case-insensitive and WebKit lowercases them, so
      // validate and de-duplicate on the normalized form.
      let normalized = scheme.lowercased()
      guard normalized.range(of: "^[a-z][a-z0-9+.-]*$", options: .regularExpression) != nil else {
        throw WebviewBundleConfigError.invalidScheme(scheme)
      }
      guard !Self.reservedSchemes.contains(normalized) else {
        throw WebviewBundleConfigError.reservedScheme(scheme)
      }
      guard seen.insert(normalized).inserted else {
        throw WebviewBundleConfigError.duplicateScheme(scheme)
      }
    }

    self.source = source
    self.protocols = protocols
    self.remote = remote
    self.updater = updater

    #if canImport(WebKit)
      self.schemeHandlers = protocols.map { proto in
        let handler: any WebviewBundleRequestHandler
        switch proto {
        case .bundle:
          handler = BundleProtocolHandler(source: source)
        case .local(_, let hosts):
          handler = ProxyProtocolHandler(hosts: hosts)
        }
        return (
          scheme: proto.scheme,
          handler: WebviewBundleSchemeHandler(handler: handler, onError: onError)
        )
      }
    #endif
  }

  @MainActor private static var sharedInstance: WebviewBundle?

  /// Returns the process-wide ``WebviewBundle``, building it from `config` on the
  /// first call.
  @MainActor
  public static func configure(_ config: WebviewBundleConfig) throws -> WebviewBundle {
    if let existing = sharedInstance {
      return existing
    }
    let bundle = try WebviewBundle(config: config)
    sharedInstance = bundle
    return bundle
  }

  /// Returns the already-configured shared instance; precondition-fails otherwise.
  @MainActor
  public static var shared: WebviewBundle {
    guard let sharedInstance else {
      preconditionFailure(
        "WebviewBundle.shared was accessed before WebviewBundle.configure(_:). "
          + "Call configure(_:) (or webviewBundle(_:) / wvb(_:)) during app setup first."
      )
    }
    return sharedInstance
  }

  /// Safely returns the shared instance, or `nil` if not configured.
  @MainActor
  public static var safeShared: WebviewBundle? {
    return sharedInstance
  }

  /// The schemes this instance intercepts.
  public var schemes: [String] { protocols.map(\.scheme) }

  #if canImport(WebKit)
    /// Registers the bundle scheme handlers on `configuration`, and bridges.
    @MainActor
    public func install(on configuration: WKWebViewConfiguration, bridge: Bridge? = nil) {
      for (scheme, handler) in schemeHandlers {
        configuration.setURLSchemeHandler(handler, forURLScheme: scheme)
      }
      let bridge = bridge ?? Bridge()
      bridge.add(WebviewBundleBridge(wvb: self))
      bridge.install(on: configuration)
    }

    /// Make `WKWebViewConfiguration` with the scheme handlers and invoke bridge
    /// installed.
    @MainActor
    public func makeConfiguration(bridge: Bridge? = nil) -> WKWebViewConfiguration {
      let configuration = WKWebViewConfiguration()
      install(on: configuration, bridge: bridge)
      return configuration
    }

    /// Make `WKWebView` configured to serve the registered bundles.
    @MainActor
    public func makeWebView(frame: CGRect = .zero, bridge: Bridge? = nil) -> WKWebView {
      WKWebView(frame: frame, configuration: makeConfiguration(bridge: bridge))
    }
  #endif
}

/// Errors thrown while constructing a ``WebviewBundle``.
public enum WebviewBundleConfigError: Swift.Error, Equatable {
  /// A protocol was given an empty scheme.
  case emptyScheme
  /// A scheme is not a syntactically valid URL scheme.
  case invalidScheme(String)
  /// A scheme is one WebKit handles natively (e.g. `http`, `https`, `file`).
  case reservedScheme(String)
  /// Two protocols share the same scheme (compared case-insensitively).
  case duplicateScheme(String)
}

/// Remote endpoint configuration for ``WebviewBundleConfig``.
public struct WebviewBundleRemoteConfig: Sendable {
  /// The base URL of the remote server, e.g. `"https://bundles.example.com"`.
  public var baseUrl: String
  public var options: RemoteOptions?

  public init(baseUrl: String, options: RemoteOptions? = nil) {
    self.baseUrl = baseUrl
    self.options = options
  }
}

/// Updater configuration, using the same options as core.
public struct WebviewBundleUpdaterConfig: Sendable {
  public var remote: WebviewBundleRemoteConfig
  public var channel: String?
  public var integrity: UpdaterIntegrityOptions?
  public var signature: UpdaterSignatureOptions?
  /// Persisted update document; defaults to `<remoteDir>/update.json`.
  public var updateFilepath: String?

  public init(
    remote: WebviewBundleRemoteConfig,
    channel: String? = nil,
    integrity: UpdaterIntegrityOptions? = nil,
    signature: UpdaterSignatureOptions? = nil,
    updateFilepath: String? = nil
  ) {
    self.remote = remote
    self.channel = channel
    self.integrity = integrity
    self.signature = signature
    self.updateFilepath = updateFilepath
  }

  fileprivate var updaterOptions: UpdaterOptions {
    UpdaterOptions(channel: channel, integrity: integrity, signature: signature)
  }
}

/// High-level configuration for ``WebviewBundle``.
public struct WebviewBundleConfig: Sendable {
  /// Source directory config, including any load/read-time verification. Defaults
  /// to the platform builtin/remote dirs.
  public var source: SourceOptions
  /// The protocols to register; each must use a unique, non-reserved scheme.
  public var protocols: [WebviewBundleProtocol]
  /// When set, a ``Remote`` and ``Updater`` are created and exposed.
  public var updater: WebviewBundleUpdaterConfig?
  /// Optional observer invoked (on the main actor) when a scheme handler fails.
  public var onError: (@Sendable (any Swift.Error) -> Void)?

  public init(
    source: SourceOptions = SourceOptions(),
    protocols: [WebviewBundleProtocol],
    updater: WebviewBundleUpdaterConfig? = nil,
    onError: (@Sendable (any Swift.Error) -> Void)? = nil
  ) {
    self.source = source
    self.protocols = protocols
    self.updater = updater
    self.onError = onError
  }
}

extension WebviewBundle {
  public convenience init(config: WebviewBundleConfig) throws {
    let source = try Source.make(config.source)
    var remote: Remote?
    var updater: Updater?
    if let updaterConfig = config.updater {
      let createdRemote = try Remote(
        baseUrl: updaterConfig.remote.baseUrl, options: updaterConfig.remote.options)
      updater = try Updater(
        source: source,
        remote: createdRemote,
        updateFilepath: updaterConfig.updateFilepath
          ?? URL(
            fileURLWithPath:
              config.source.remoteDir ?? Source.defaultRemoteDir()
          ).appendingPathComponent("update.json").path,
        options: updaterConfig.updaterOptions
      )
      remote = createdRemote
    }
    try self.init(
      source: source,
      protocols: config.protocols,
      remote: remote,
      updater: updater,
      onError: config.onError
    )
  }
}

/// Returns the process-wide ``WebviewBundle``; alias for ``WebviewBundle/configure(_:)``.
@MainActor
public func webviewBundle(_ config: WebviewBundleConfig) throws -> WebviewBundle {
  try WebviewBundle.configure(config)
}

/// Short alias for ``webviewBundle(_:)``.
@MainActor
public func wvb(_ config: WebviewBundleConfig) throws -> WebviewBundle {
  try webviewBundle(config)
}
