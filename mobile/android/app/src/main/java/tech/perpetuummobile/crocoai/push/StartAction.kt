package tech.perpetuummobile.crocoai.push

/** What NtfyService.onStartCommand does (pure, so it is unit-tested without the Android runtime). */
enum class StartAction { STOP, LISTEN, RECONNECT, KEEP }

/**
 * [foreground]: startForeground() succeeded (Android 12+ refuses it for a background start, e.g. a sticky
 * restart while the app isn't battery-exempt); [configured]: start() config saved; [listening]: stream thread
 * alive; [reconnect]: start() delivered a new topic.
 */
fun startAction(foreground: Boolean, configured: Boolean, listening: Boolean, reconnect: Boolean): StartAction = when {
    !foreground || !configured -> StartAction.STOP
    !listening -> StartAction.LISTEN
    reconnect -> StartAction.RECONNECT
    else -> StartAction.KEEP
}
