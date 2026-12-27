package dev.wvb

import java.io.ByteArrayInputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ResponseStreamsTest {
    private val body = byteArrayOf(1, 2, 3)

    @Test
    fun skippingThePrefixLeavesTheBody() {
        val stream = SkippablePrefixInputStream(100, ByteArrayInputStream(body))
        assertEquals(0, stream.available())
        assertEquals(60, stream.skip(60))
        assertEquals(40, stream.skip(60))
        assertArrayEquals(body, stream.readBytes())
    }

    @Test
    fun readingThePrefixYieldsZeros() {
        val stream = SkippablePrefixInputStream(2, ByteArrayInputStream(body))
        assertArrayEquals(byteArrayOf(0, 0, 1, 2, 3), stream.readBytes())
    }

    @Test
    fun parsesTheRangeStart() {
        assertEquals(100L, parseRangeStart("bytes 100-199/1000"))
        assertNull(parseRangeStart("bytes */1000"))
        assertNull(parseRangeStart(null))
    }
}
