package tech.perpetuummobile.crocoai.push

/** Pure rules of the ntfy listener's health (JVM unit-tested: ListenerHealthTest). */

/** The stream counts as alive when a line (open / keepalive every 45 s / message) arrived this recently. */
const val ALIVE_WINDOW_MS = 5 * 60 * 1000L

/**
 * HeartbeatWorker says "this phone still listens" only when it is true: a fresh stream and notifications that can be
 * shown. Otherwise it stays silent and the server falls back to WhatsApp after rules.PUSH_ANDROID_STALE_MS.
 */
fun heartbeatAllowed(aliveAtMs: Long, nowMs: Long, notificationsEnabled: Boolean, channelEnabled: Boolean): Boolean =
    notificationsEnabled && channelEnabled && aliveAtMs > 0 && nowMs - aliveAtMs in 0..ALIVE_WINDOW_MS

/** Sleeps [ms]; false when interrupted (RECONNECT: a new config waits, connect now). Clears the interrupt flag. */
fun backoffSleep(ms: Long): Boolean = try {
    Thread.sleep(ms)
    true
} catch (e: InterruptedException) {
    false
}

enum class ListenEnd { DONE, STOP, RELISTEN }

/**
 * The stream loop ended. [running]: the service was not destroyed; [configured]: a usable config exists now (a
 * start() may have saved a new one while the loop was ending - then it must keep listening, not stop the service).
 */
fun listenEnd(running: Boolean, configured: Boolean): ListenEnd = when {
    !running -> ListenEnd.DONE
    configured -> ListenEnd.RELISTEN
    else -> ListenEnd.STOP
}
