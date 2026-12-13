package dev.wvb.testapp

import android.annotation.SuppressLint
import android.app.Activity
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import dev.wvb.BundleBuilder
import dev.wvb.BundleProtocolHandler
import dev.wvb.BundleProtocolOptions
import dev.wvb.Compression
import dev.wvb.HttpMethod
import dev.wvb.HttpResponse
import dev.wvb.Source
import dev.wvb.SourceConfig
import dev.wvb.writeBundleToBytes
import kotlinx.coroutines.runBlocking
import java.io.File

/**
 * Plays the shared range test page (`range-test.html`) in a WebView served by the bundle protocol,
 * the way `webview-bundle-android` intercepts requests, and logs the page's results under
 * [TAG] as `RESULT <json>`.
 *
 * The `mode` extra picks how bodies are sent: `buffered` reads each body in one part (a control for
 * memory use), and `stream` (the default) streams them, read with the blocking `nextBlocking()`. A
 * mode containing `async` reads them with the suspending `next()` instead, one containing `256k`
 * streams parts of 256 KiB instead of the default 1 MiB, and one containing `capped` limits a range
 * response to 1000 KiB (e.g. `stream-async-capped`). With a `bench` extra
 * naming a scenario, the benchmark page of the bundle copied to `files/bench` is run instead, and
 * the process's peak memory and CPU time are added to its result.
 */
class RangeWebViewActivity : Activity() {
    private lateinit var webView: WebView
    private var bench: String? = null

    private val mode get() = intent.getStringExtra("mode") ?: "stream"
    private val buffered get() = mode == "buffered"
    private val async get() = "async" in mode
    private val partSize
        get() = when {
            buffered -> 4uL * 1024uL * 1024uL * 1024uL
            "256k" in mode -> 256uL * 1024uL
            else -> null
        }
    private val maxRangeLength get() = if ("capped" in mode) 1000uL * 1024uL else null

    /** The bundle copied to `files/bench` (e.g. with `adb shell run-as dev.wvb.testapp`). */
    private fun benchSource(): Source {
        val root = File(filesDir, "bench")
        return Source(
            SourceConfig(
                builtinDir = File(root, "builtin").absolutePath,
                remoteDir = File(root, "remote").absolutePath,
                builtinManifestFilepath = null,
                remoteManifestFilepath = null,
            )
        )
    }

    /** Peak resident set size of the process (`VmHWM`), in KiB. */
    private fun peakRssKb(): Long =
        File("/proc/self/status").readLines().first { it.startsWith("VmHWM:") }
            .removePrefix("VmHWM:").trim().removeSuffix("kB").trim().toLong()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        bench = intent.getStringExtra("bench")
        val options = BundleProtocolOptions(partSize = partSize, maxRangeLength = maxRangeLength)
        val handler = BundleProtocolHandler(if (bench != null) benchSource() else writeMediaSource(), options)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                Log.i(TAG, "console ${message.message()}")
                return true
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.host != HOST && request.url.host != BENCH_HOST) return null
                val method = if (request.method.equals("HEAD", ignoreCase = true)) HttpMethod.HEAD else HttpMethod.GET
                val response = runBlocking { handler.handle(method, request.url.toString(), request.requestHeaders) }
                if (bench == null) {
                    val range = request.requestHeaders.entries.firstOrNull { it.key.equals("range", ignoreCase = true) }?.value
                    Log.i(TAG, "request ${request.url.path} range=$range -> ${response.status()} ${response.headers()["content-range"] ?: ""} done=${response.isDone()}")
                }
                return webResourceResponse(response)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.scheme != "e2e-report") return false
                var result = Uri.decode(request.url.encodedQuery)
                if (bench != null) {
                    val stats = "\"mode\":\"$mode\"," +
                        "\"peakMB\":${peakRssKb() / 1024.0},\"cpuMs\":${android.os.Process.getElapsedCpuTime()}"
                    result = result.removeSuffix("}") + (if (result.length > 2) "," else "") + stats + "}"
                }
                Log.i(TAG, "RESULT $result")
                finish()
                return true
            }
        }
        setContentView(webView)
        if (bench != null) {
            webView.loadUrl("https://$BENCH_HOST/?scenario=$bench&iters=${intent.getStringExtra("iters") ?: "5"}")
        } else {
            webView.loadUrl("https://$HOST/?report")
        }
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    private fun writeMediaSource(): Source {
        val root = File(cacheDir, "wvb-range-webview").apply { deleteRecursively() }
        val remoteDir = File(root, "remote")
        val bundleDir = File(remoteDir, "media").apply { mkdirs() }
        val builtinDir = File(root, "builtin").apply { mkdirs() }
        File(remoteDir, "manifest.json").writeText(
            """{"manifestVersion":1,"bundles":{"media":{"versions":{"1.0.0":{}},"currentVersion":"1.0.0"}}}""",
        )
        val page = assets.open("range-test.html").use { it.readBytes() }
        val video = assets.open("video.mp4").use { it.readBytes() }
        val builder = BundleBuilder(null)
        builder.insertEntry("/index.html", page, "text/html", null)
        builder.insertEntry("/video.mp4", video, "video/mp4", null, Compression.NO)
        builder.insertEntry("/video.lz4.mp4", video, "video/mp4", null, Compression.LZ4)
        File(bundleDir, "1.0.0.wvb").writeBytes(writeBundleToBytes(builder.build(null)))
        return Source(
            SourceConfig(
                builtinDir = builtinDir.absolutePath,
                remoteDir = remoteDir.absolutePath,
                builtinManifestFilepath = null,
                remoteManifestFilepath = null,
            )
        )
    }

    private fun webResourceResponse(response: HttpResponse): WebResourceResponse {
        val status = response.status().toInt()
        val headers = response.headers()
        // WebView skips the range start of the stream itself, so a partial body is placed after a
        // skippable prefix of that length.
        val rangeStart = headers.entries.firstOrNull { it.key.equals("content-range", ignoreCase = true) }
            ?.value?.removePrefix("bytes ")?.substringBefore('-')?.toLongOrNull()
        val body = ResponseBodyInputStream(response, async)
        val stream = if (status == 206 && rangeStart != null) SkippablePrefixInputStream(rangeStart, body) else body
        val contentType = headers.entries.firstOrNull { it.key.equals("content-type", ignoreCase = true) }?.value
        val mimeType = contentType?.substringBefore(';')?.trim() ?: "application/octet-stream"
        val charset = contentType?.substringAfter("charset=", "")?.takeIf { it.isNotEmpty() }
        return WebResourceResponse(
            mimeType,
            charset,
            status,
            REASONS[status] ?: "OK",
            headers,
            stream,
        )
    }

    /**
     * Reads a response body: its `chunk()`, then the parts pulled from the bundle as it is consumed
     * when the body is streamed.
     *
     * WebView reads the body on a background thread, so the parts are read with the blocking
     * `nextBlocking()`, which costs less per part than the suspending `next()` (used if [async]).
     */
    private class ResponseBodyInputStream(private val response: HttpResponse, private val async: Boolean) :
        java.io.InputStream() {
        private var part = response.chunk()
        private var pos = 0
        private var done = response.isDone()

        /** Makes sure a part with unread bytes is at hand, returning `false` at the end of the body. */
        private fun fill(): Boolean {
            while (pos >= part.size) {
                if (done) return false
                val next = try {
                    if (async) runBlocking { response.next() } else response.nextBlocking()
                } catch (e: Exception) {
                    close()
                    throw java.io.IOException(e)
                }
                if (next == null) {
                    close()
                    return false
                }
                part = next
                pos = 0
            }
            return true
        }

        override fun read(): Int = if (fill()) part[pos++].toInt() and 0xff else -1

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (!fill()) return -1
            val n = minOf(len, part.size - pos)
            System.arraycopy(part, pos, b, off, n)
            pos += n
            return n
        }

        override fun available(): Int = part.size - pos

        override fun close() {
            done = true
            response.close()
        }
    }

    /**
     * Reads as `prefix` zero bytes, meant to be skipped, followed by [body].
     *
     * `available()` is left at 0: WebView fails the request when it reports the prefix.
     */
    private class SkippablePrefixInputStream(private var prefix: Long, private val body: java.io.InputStream) :
        java.io.InputStream() {
        override fun skip(n: Long): Long {
            if (prefix == 0L) return body.skip(n)
            val skipped = minOf(n, prefix)
            prefix -= skipped
            return skipped
        }

        override fun read(): Int {
            if (prefix == 0L) return body.read()
            prefix--
            return 0
        }

        override fun close() = body.close()

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (prefix == 0L) return body.read(b, off, len)
            val n = minOf(len.toLong(), prefix).toInt()
            java.util.Arrays.fill(b, off, off + n, 0)
            prefix -= n
            return n
        }
    }

    companion object {
        const val TAG = "WvbRangeTest"
        private const val HOST = "media.wvb"
        private const val BENCH_HOST = "bench.wvb"
        private val REASONS = mapOf(200 to "OK", 206 to "Partial Content", 404 to "Not Found", 416 to "Range Not Satisfiable")
    }
}
