package tech.perpetuummobile.crocoai.push

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission

/**
 * Android push without Google services (contract: app/public/js/native.js).
 *   start({ url, topic, heartbeatUrl, secret })  stop()  getLaunchLink() -> { link }  requestBatteryExemption()
 *   checkPermissions() / requestPermissions() -> { receive }   event linkOpened({ link })
 */
@CapacitorPlugin(
    name = "CrocoPush",
    permissions = [Permission(alias = CrocoPushPlugin.RECEIVE, strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
class CrocoPushPlugin : Plugin() {

    /** Link of the notification tap that opened the app before JS was listening. */
    private var launchLink: String? = null

    override fun load() {
        NtfyService.createChannels(context)
        launchLink = takeLink(activity.intent) // cold start from a notification tap
        try {
            NtfyService.start(context) // e.g. the user force-stopped the app and opened it again
        } catch (e: IllegalStateException) {
            Log.w(TAG, "listener not started: ${e.message}")
        }
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        val link = takeLink(intent) ?: return
        if (hasListeners(EVENT_LINK)) notifyListeners(EVENT_LINK, JSObject().put("link", link)) else launchLink = link
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val cfg = PushConfig(
            url = call.https("url") ?: return,
            topic = call.getString("topic")?.takeIf { it.startsWith("cro_") } ?: return call.reject("topic must be cro_*"),
            heartbeatUrl = call.https("heartbeatUrl") ?: return,
            secret = call.getString("secret")?.ifEmpty { null } ?: return call.reject("secret required"),
        )
        PushStore.save(context, cfg)
        try {
            NtfyService.start(context, reconnect = true)
        } catch (e: IllegalStateException) {
            return call.reject("listener not started: ${e.message}")
        }
        HeartbeatWorker.schedule(context)
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        disablePush(context)
        call.resolve()
    }

    @PluginMethod
    fun getLaunchLink(call: PluginCall) {
        val link = launchLink
        launchLink = null
        call.resolve(JSObject().put("link", link))
    }

    @PluginMethod
    fun requestBatteryExemption(call: PluginCall) {
        val pm = context.getSystemService(PowerManager::class.java)
        if (!pm.isIgnoringBatteryOptimizations(context.packageName)) {
            val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
            try {
                activity.startActivity(i)
            } catch (e: ActivityNotFoundException) {
                Log.w(TAG, "no battery optimization screen on this device")
            }
        }
        call.resolve()
    }

    // Before Android 13 there is no runtime permission: report whether notifications are switched on for the app.
    @PluginMethod
    override fun checkPermissions(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) super.checkPermissions(call) else resolveLegacy(call)
    }

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) super.requestPermissions(call) else resolveLegacy(call)
    }

    private fun resolveLegacy(call: PluginCall) {
        val on = NotificationManagerCompat.from(context).areNotificationsEnabled()
        call.resolve(JSObject().put(RECEIVE, if (on) "granted" else "denied"))
    }

    /** The tap's link, once: removed from the intent, ignored when Android replays the intent from Recents. */
    private fun takeLink(intent: Intent?): String? {
        if (intent == null || (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null
        val link = intent.getStringExtra(NtfyService.EXTRA_LINK) ?: return null
        intent.removeExtra(NtfyService.EXTRA_LINK)
        return link
    }

    /** An https URL option, or null after rejecting the call (the secret never travels over plain http). */
    private fun PluginCall.https(key: String): String? {
        val v = getString(key)
        if (v == null || !v.startsWith("https://")) {
            reject("$key must be an https URL")
            return null
        }
        return v
    }

    companion object {
        const val RECEIVE = "receive"
        private const val EVENT_LINK = "linkOpened"
        private const val TAG = "CrocoPush"
    }
}
