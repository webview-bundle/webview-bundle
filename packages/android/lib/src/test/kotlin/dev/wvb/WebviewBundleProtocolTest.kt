package dev.wvb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class WebviewBundleProtocolTest {
    @Test
    fun bundleHasNoOptionsByDefault() {
        for (protocol in listOf(WebviewBundleProtocol.bundle(), WebviewBundleProtocol.bundle {})) {
            assertNull(protocol.partSize)
            assertNull(protocol.maxRangeLength)
        }
    }

    @Test
    fun bundleKeepsOptionsWithPassthrough() {
        val protocol = WebviewBundleProtocol.bundle(partSize = 1024u, maxRangeLength = 4096u) {
            passthrough("example.com")
        }

        assertEquals(1024uL, protocol.partSize)
        assertEquals(4096uL, protocol.maxRangeLength)
        assertFalse(protocol.matches("example.com"))
    }
}
