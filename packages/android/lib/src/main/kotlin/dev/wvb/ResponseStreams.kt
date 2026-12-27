package dev.wvb

import java.io.IOException
import java.io.InputStream

/**
 * Reads a streamed response body: its [HttpResponse.chunk], then the parts read
 * from the bundle as the stream is consumed.
 *
 * The WebView reads a body on a background thread, so the parts are read with the
 * blocking [HttpResponse.nextBlocking], which costs less per part than suspending.
 */
internal class ResponseBodyInputStream(private val response: HttpResponse) : InputStream() {
    private var part = response.chunk()
    private var pos = 0
    private var done = response.isDone()

    /** Makes sure a part with unread bytes is at hand; `false` at the end of the body. */
    private fun fill(): Boolean {
        while (pos >= part.size) {
            if (done) return false
            val next = try {
                response.nextBlocking()
            } catch (error: Exception) {
                close()
                throw IOException(error)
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
 * Reads as [prefix] zero bytes, meant to be skipped, followed by [body].
 *
 * [available] is left at 0: the WebView fails the request when it reports the prefix.
 */
internal class SkippablePrefixInputStream(
    private var prefix: Long,
    private val body: InputStream,
) : InputStream() {
    override fun skip(n: Long): Long {
        if (prefix == 0L) return body.skip(n)
        val skipped = n.coerceIn(0, prefix)
        prefix -= skipped
        return skipped
    }

    override fun read(): Int {
        if (prefix == 0L) return body.read()
        prefix--
        return 0
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (prefix == 0L) return body.read(b, off, len)
        val n = minOf(len.toLong(), prefix).toInt()
        b.fill(0, off, off + n)
        prefix -= n
        return n
    }

    override fun close() = body.close()
}
