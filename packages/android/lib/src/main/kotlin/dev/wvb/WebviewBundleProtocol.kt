package dev.wvb


/**
 * Configures which request hosts a [WebviewBundleProtocol.Bundle] **passes through
 * to the network** instead of serving from the bundle.
 */
class BundlePassthrough internal constructor() {
    private val exactHosts = mutableSetOf<String>()
    private val domainSuffixes = mutableListOf<String>()
    private val predicates = mutableListOf<(String) -> Boolean>()

    /** Pass requests to this exact host through to the network, e.g. `"example.com"`. */
    @Suppress("unused")
    fun passthrough(host: String) {
        exactHosts += host.trim().lowercase()
    }

    /**
     * Pass requests to any host under [domain] through to the network.
     */
    @Suppress("unused")
    fun passthroughDomain(domain: String) {
        val normalized = domain.trim().trim('.').lowercase()
        require(normalized.isNotEmpty()) { "passthrough domain must not be empty" }
        domainSuffixes += normalized
    }

    /** Pass requests whose host satisfies [predicate] through to the network. */
    @Suppress("unused")
    fun passthrough(predicate: (host: String) -> Boolean) {
        predicates += predicate
    }

    internal fun shouldPassthrough(host: String): Boolean {
        val lower = host.lowercase()
        if (lower in exactHosts) return true
        if (domainSuffixes.any { lower == it || lower.endsWith(".$it") }) return true
        return predicates.any { it(host) }
    }
}

/**
 * Binds `https` hosts served inside a `WebView` to a webview-bundle request handler.
 */
sealed class WebviewBundleProtocol {
    /** Returns `true` if this protocol should serve a request to [host]. */
    internal abstract fun matches(host: String): Boolean

    /**
     * Serves entries from the bundle source. Handles every `https` host except
     * those the optional [passthrough] sends to the network.
     *
     * @property partSize the approximate size of the parts a response body is streamed
     *   in (`null`: 1 MiB).
     * @property maxRangeLength the most bytes a response to a range request holds
     *   (`null`: no limit).
     */
    class Bundle internal constructor(
        private val passthrough: BundlePassthrough?,
        internal val partSize: ULong? = null,
        internal val maxRangeLength: ULong? = null,
    ) : WebviewBundleProtocol() {
        override fun matches(host: String): Boolean =
            passthrough == null || !passthrough.shouldPassthrough(host)
    }

    /**
     * Proxies requests to local HTTP servers. [hosts] maps a full request host to
     * a local base URL, e.g. `mapOf("app.wvb" to "http://10.0.2.2:3000")`.
     */
    class Local internal constructor(
        internal val hosts: Map<String, String>,
    ) : WebviewBundleProtocol() {
        private val keys = hosts.keys.map { it.lowercase() }.toSet()
        override fun matches(host: String): Boolean = host.lowercase() in keys
    }

    companion object {
        /**
         * A [Bundle] protocol that serves data from the bundle source.
         *
         * @param partSize see [Bundle.partSize].
         * @param maxRangeLength see [Bundle.maxRangeLength].
         */
        @Suppress("unUsed")
        fun bundle(partSize: ULong? = null, maxRangeLength: ULong? = null): Bundle =
            Bundle(null, partSize, maxRangeLength)

        /**
         * A [Bundle] protocol that passes hosts selected by the [passthrough]
         * builder through to the network:
         *
         * ```kotlin
         * WebviewBundleProtocol.bundle {
         *     passthrough("example.com")          // exact host
         *     passthroughDomain("googleapis.com") // host + subdomains
         *     passthrough { it.endsWith(".cdn.net") }
         * }
         * ```
         *
         * @param partSize see [Bundle.partSize].
         * @param maxRangeLength see [Bundle.maxRangeLength].
         */
        @Suppress("unUsed")
        fun bundle(
            partSize: ULong? = null,
            maxRangeLength: ULong? = null,
            passthrough: BundlePassthrough.() -> Unit,
        ): Bundle = Bundle(BundlePassthrough().apply(passthrough), partSize, maxRangeLength)

        /**
         * A [Local] dev-proxy protocol mapping full request hosts to local base
         * URLs, e.g. `local(mapOf("app.wvb" to "http://10.0.2.2:3000"))`.
         */
        @Suppress("unUsed")
        fun local(hosts: Map<String, String>): Local = Local(hosts)
    }
}
