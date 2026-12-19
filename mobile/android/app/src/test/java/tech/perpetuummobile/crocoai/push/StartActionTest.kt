package tech.perpetuummobile.crocoai.push

import org.junit.Assert.assertEquals
import org.junit.Test

class StartActionTest {

    @Test
    fun foregroundRefusedStopsWithoutRestart() {
        // Android 12+ background start (sticky restart, app not battery-exempt): must not crash or loop.
        for (configured in listOf(true, false)) for (listening in listOf(true, false)) for (reconnect in listOf(true, false)) {
            assertEquals(StartAction.STOP, startAction(foreground = false, configured, listening, reconnect))
        }
    }

    @Test
    fun noConfigStops() {
        assertEquals(StartAction.STOP, startAction(foreground = true, configured = false, listening = false, reconnect = false))
        assertEquals(StartAction.STOP, startAction(foreground = true, configured = false, listening = true, reconnect = true))
    }

    @Test
    fun configuredListensOrReconnects() {
        assertEquals(StartAction.LISTEN, startAction(foreground = true, configured = true, listening = false, reconnect = false))
        assertEquals(StartAction.LISTEN, startAction(foreground = true, configured = true, listening = false, reconnect = true))
        assertEquals(StartAction.RECONNECT, startAction(foreground = true, configured = true, listening = true, reconnect = true))
        assertEquals(StartAction.KEEP, startAction(foreground = true, configured = true, listening = true, reconnect = false))
    }
}
