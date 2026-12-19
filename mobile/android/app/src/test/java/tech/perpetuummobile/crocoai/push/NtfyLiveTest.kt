package tech.perpetuummobile.crocoai.push

import okhttp3.OkHttpClient
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * Opt-in smoke test against the real ntfy server (anonymous read-only on cro_*):
 *   NTFY_LIVE_TOPIC=cro_... mobile/scripts/build-android.sh test
 * The topic needs at least one cached message (publish one with the CrocoAI token first).
 */
class NtfyLiveTest {

    private val base = "https://crocoai-push.perpetuummobile.tech"

    @Test
    fun readsCachedMessagesFromTheRealServer() {
        val topic = System.getenv("NTFY_LIVE_TOPIC").orEmpty()
        assumeTrue("NTFY_LIVE_TOPIC not set", topic.startsWith("cro_"))
        val http = OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build()
        val got = mutableListOf<NtfyMessage>()
        var opened = false

        // poll=1 makes the server send the cached messages and close, so read() returns.
        val url = NtfyParser.streamUrl(base, topic, "all") + "&poll=1"
        NtfyStream(http).read(url, onOpen = { opened = true }) { got += it }

        println("live ntfy: ${got.size} message(s): $got")
        assertTrue(opened)
        assertTrue(got.isNotEmpty())
        assertTrue(got.all { it.id.isNotEmpty() })

        // Reconnect with since=<last id>: only what came after it (nothing here).
        val after = mutableListOf<NtfyMessage>()
        NtfyStream(http).read(NtfyParser.streamUrl(base, topic, got.last().id) + "&poll=1", {}) { after += it }
        assertTrue(after.isEmpty())
    }
}
