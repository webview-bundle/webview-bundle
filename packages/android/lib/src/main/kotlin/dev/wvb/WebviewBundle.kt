package dev.wvb

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import dev.wvb.WebviewBundle.Companion.getInstance
import kotlinx.coroutines.runBlocking

/** Remote endpoint configuration for [WebviewBundleUpdaterConfig]. */
data class WebviewBundleRemoteConfig(
    /** The base URL of the remote server, e.g. `"https://bundles.example.com"`. */
    val baseUrl: String,
    val options: RemoteOptions? = null,
)

/** Updater configuration for [WebviewBundleConfig]. */
data class WebviewBundleUpdaterConfig(
    val remote: WebviewBundleRemoteConfig,
    /** Release channel (e.g. `"stable"`, `"beta"`). */
    val channel: String? = null,
    val integrity: UpdaterIntegrityOptions? = null,
    val signature: UpdaterSignatureOptions? = null,
    /** Persisted update document; defaults to `<remoteDir>/update.json`. */
    val updateFilepath: String? = null,
)

/**
 * Configuration for [WebviewBundle].
 *
 * @property protocols protocols to register, evaluated in order (first whose
 *   matcher accepts the host wins). [WebviewBundleProtocol.bundle] matches every
 *   host, so register it last.
 * @property source bundle source config; defaults to app-private directories.
 * @property updater when set, a [Remote] and [Updater] are created and exposed.
 * @property onError invoked on the WebView's request thread when a protocol fails
 *   to serve a request.
 */
class WebviewBundleConfig(
    val protocols: List<WebviewBundleProtocol>,
    val source: SourceOptions = SourceOptions(),
    val updater: WebviewBundleUpdaterConfig? = null,
    val onError: ((Throwable) -> Unit)? = null,
)

/** Configuration for [WebviewBundle.install]. */
class InstallOptions {
    /** A [WebViewClient] whose callbacks are preserved; the bundle-serving client wraps it. */
    var delegate: WebViewClient? = null

    /** Disable adding the `window.wvbAndroid` [Bridge] interface. */
    var disableBridge: Boolean = false

    /** Register native handlers for web-side `invoke()` calls; runs against a fresh [Bridge]. */
    var bridge: (Bridge.() -> Unit)? = null
}

/** A registered protocol paired with its FFI request handler. */
private class RegisteredProtocol(
    val protocol: WebviewBundleProtocol,
    val handle: suspend (HttpMethod, String, Map<String, String>?, ByteArray?) -> HttpResponse,
    val closeable: AutoCloseable,
)

/**
 * The primary class for webview-bundle API.
 */
class WebviewBundle private constructor(
    /** The bundle source requests are served from. */
    val source: Source,
    /** The remote endpoint, when an [WebviewBundleUpdaterConfig] was provided. */
    val remote: Remote?,
    /** The updater, when an [WebviewBundleUpdaterConfig] was provided. */
    val updater: Updater?,
    private val protocols: List<RegisteredProtocol>,
    private val onError: ((Throwable) -> Unit)?,
) : AutoCloseable {

    /**
     * Resolves [request] against the registered protocols, or returns `null` when
     * no protocol owns the host (so the WebView loads it normally).
     *
     * Called from [WebViewClient.shouldInterceptRequest] on a background thread; a
     * handler failure is reported to [onError] and respond http response with `500` status.
     */
    fun handleRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url ?: return null
        if (!url.scheme.equals("http", ignoreCase = true) &&
            !url.scheme.equals("https", ignoreCase = true)
        ) return null
        val rawHost = url.host ?: return null
        // Hosts are case-insensitive, but the bundle name / local lookup downstream
        // is not, so canonicalize the host (only) to lowercase before dispatch.
        val host = rawHost.lowercase()
        val registered = protocols.firstOrNull { it.protocol.matches(host) } ?: return null

        val method = httpMethodFrom(request.method)
        val headers = request.requestHeaders?.takeIf { it.isNotEmpty() }
        val uri = if (rawHost == host) {
            url.toString()
        } else {
            val authority = if (url.port >= 0) "$host:${url.port}" else host
            url.buildUpon().encodedAuthority(authority).build().toString()
        }

        return try {
            val response = runBlocking { registered.handle(method, uri, headers, null) }
            response.toWebResourceResponse()
        } catch (error: Exception) {
            // Only handler exceptions fail closed as a 500; fatal Errors (OOM, a
            // missing native library, …) propagate.
            val response = errorWebResourceResponse(error)
            runCatching { onError?.invoke(error) }
            response
        }
    }

    /**
     * A [WebViewClient] that serves the registered bundles, optionally forwarding
     * other callbacks to [delegate]. Low-level seam; [install] is the high-level entry.
     */
    fun createWebViewClient(delegate: WebViewClient? = null): WebViewClient =
        WebviewBundleClient(this, delegate)

    /**
     * Install webview bundle features to given [webView].
     */
    fun install(webView: WebView, configure: InstallOptions.() -> Unit = {}): AutoCloseable {
        val options = InstallOptions().apply(configure)
        webView.webViewClient = createWebViewClient(options.delegate)
        val bridgeHandle = if (!options.disableBridge) {
            Bridge().also { bridge ->
                options.bridge?.invoke(bridge)
                bridge.add(WebviewBundleBridge(this@WebviewBundle))
                bridge.attach(webView)
            }
        } else {
            AutoCloseable {}
        }
        return bridgeHandle
    }

    /**
     * Releases the underlying handles and clears the process-wide instance so a
     * later [getInstance] rebuilds it. Does not touch per-WebView bridges.
     */
    override fun close() {
        synchronized(Companion) { if (instance === this) instance = null }
        protocols.forEach { runCatching { it.closeable.close() } }
        runCatching { updater?.close() }
        runCatching { remote?.close() }
        runCatching { source.close() }
    }

    companion object {
        /** The logcat tag prefix the SDK logs under; filter on `webview-bundle.*`. */
        const val LOG_SUBSYSTEM: String = "webview-bundle"

        @Volatile
        private var instance: WebviewBundle? = null

        /**
         * Returns the process-wide [WebviewBundle], building it from [config] on the
         * first call. Single-instance per process: [config] is honored only on the
         * first call; later calls return the existing instance and ignore it.
         *
         * @throws Exception if the source or a native handle cannot be built.
         */
        fun getInstance(context: Context, config: WebviewBundleConfig): WebviewBundle =
            instance ?: synchronized(this) {
                instance ?: create(context.applicationContext, config).also { instance = it }
            }

        /** Alias for [getInstance]; returns the shared instance, building it on first use. */
        operator fun invoke(context: Context, config: WebviewBundleConfig): WebviewBundle =
            getInstance(context, config)

        private fun create(context: Context, config: WebviewBundleConfig): WebviewBundle {
            WvbAndroid.initialize(context)
            val source = makeSource(context, config.source)

            var remote: Remote? = null
            var updater: Updater? = null
            val registered = mutableListOf<RegisteredProtocol>()
            try {
                config.updater?.let { updaterConfig ->
                    val createdRemote = Remote(updaterConfig.remote.baseUrl, updaterConfig.remote.options)
                    remote =
                        createdRemote // assign before Updater(), so a throw there still closes it
                    updater = Updater(
                        source,
                        createdRemote,
                        updaterConfig.updateFilepath ?: java.io.File(
                            config.source.remoteDir ?: defaultRemoteDir(context), "update.json"
                        ).absolutePath,
                        UpdaterOptions(
                            channel = updaterConfig.channel,
                            integrity = updaterConfig.integrity,
                            signature = updaterConfig.signature,
                        ),
                    )
                }

                config.protocols.forEach { protocol ->
                    registered += when (protocol) {
                        is WebviewBundleProtocol.Bundle -> {
                            val handler = BundleProtocolHandler(
                                source,
                                BundleProtocolOptions(
                                    partSize = protocol.partSize,
                                    maxRangeLength = protocol.maxRangeLength,
                                ),
                            )
                            RegisteredProtocol(protocol, handler::handle, handler)
                        }

                        is WebviewBundleProtocol.Local -> {
                            // Lowercase the host keys to match the case-insensitive
                            // matcher and the lowercased request host.
                            val handler =
                                ProxyProtocolHandler(protocol.hosts.mapKeys { it.key.lowercase() })
                            RegisteredProtocol(protocol, handler::handle, handler)
                        }
                    }
                }
            } catch (error: Throwable) {
                registered.forEach { runCatching { it.closeable.close() } }
                runCatching { updater?.close() }
                runCatching { remote?.close() }
                runCatching { source.close() }
                throw error
            }

            return WebviewBundle(source, remote, updater, registered, config.onError)
        }
    }
}

/** Alias for [WebviewBundle.getInstance]; returns the shared instance, building it on first use. */
fun webviewBundle(context: Context, config: WebviewBundleConfig): WebviewBundle =
    getInstance(context, config)

/** Short alias for [webviewBundle]. */
fun wvb(context: Context, config: WebviewBundleConfig): WebviewBundle =
    getInstance(context, config)
