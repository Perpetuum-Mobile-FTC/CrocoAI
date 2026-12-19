package tech.perpetuummobile.crocoai.push

import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class ListenerHealthTest {

    private val now = 1_000_000_000L

    @Test
    fun heartbeatOnlyWithAFreshStreamAndNotificationsOn() {
        val fresh = now - 60_000
        assertTrue(heartbeatAllowed(fresh, now, notificationsEnabled = true, channelEnabled = true))
        assertTrue(heartbeatAllowed(now - ALIVE_WINDOW_MS, now, notificationsEnabled = true, channelEnabled = true))
        // listener dead / never connected
        assertFalse(heartbeatAllowed(now - ALIVE_WINDOW_MS - 1, now, notificationsEnabled = true, channelEnabled = true))
        assertFalse(heartbeatAllowed(0, now, notificationsEnabled = true, channelEnabled = true))
        // notifications switched off for the app, or the "Notificări" channel muted (importance NONE)
        assertFalse(heartbeatAllowed(fresh, now, notificationsEnabled = false, channelEnabled = true))
        assertFalse(heartbeatAllowed(fresh, now, notificationsEnabled = true, channelEnabled = false))
        // a clock that went backwards is not "fresh"
        assertFalse(heartbeatAllowed(now + 10 * 60_000, now, notificationsEnabled = true, channelEnabled = true))
    }

    @Test
    fun streamReportsEveryLineAsAlive() {
        val server = ServerSocket(0)
        val t = thread {
            server.accept().use { s ->
                s.getInputStream().bufferedReader().let { r -> while (r.readLine().orEmpty().isNotEmpty()) Unit }
                s.getOutputStream().write(
                    ("HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nConnection: close\r\n\r\n" +
                        "{\"id\":\"o\",\"event\":\"open\"}\n{\"id\":\"k\",\"event\":\"keepalive\"}\n" +
                        "{\"id\":\"m\",\"event\":\"message\",\"title\":\"T\",\"message\":\"M\"}\n").toByteArray(),
                )
            }
        }
        val http = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()
        var opened = 0
        var alive = 0
        val got = mutableListOf<String>()
        NtfyStream(http).read("http://127.0.0.1:${server.localPort}/cro_x/json", onOpen = { opened++ }, onLine = { alive++ }) { got += it.id }
        t.join()
        server.close()
        assertEquals(1, opened)
        assertEquals(3, alive) // open, keepalive and message lines all prove the connection lives
        assertEquals(listOf("m"), got)
    }

    @Test
    fun interruptedBackoffMeansReconnectNow() {
        assertTrue(backoffSleep(1))
        var result: Boolean? = null
        val sleeper = thread { result = backoffSleep(60_000) }
        Thread.sleep(50)
        val t0 = System.nanoTime()
        sleeper.interrupt()
        sleeper.join(2_000)
        assertFalse(sleeper.isAlive)
        assertEquals(false, result)
        assertTrue(System.nanoTime() - t0 < TimeUnit.SECONDS.toNanos(2))
    }

    @Test
    fun listenerEndDecision() {
        // service stopping (onDestroy): nothing to do
        assertEquals(ListenEnd.DONE, listenEnd(running = false, configured = true))
        assertEquals(ListenEnd.DONE, listenEnd(running = false, configured = false))
        // config gone / unusable: stop (only if no newer start arrived, see stopSelf(lastStartId))
        assertEquals(ListenEnd.STOP, listenEnd(running = true, configured = false))
        // a fresh start() saved a new config while the old loop was ending: keep listening
        assertEquals(ListenEnd.RELISTEN, listenEnd(running = true, configured = true))
    }
}
