package tech.perpetuummobile.crocoai.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/** Reconnects after a reboot or an app update (both may start a foreground service from the background). */
class BootReceiver : BroadcastReceiver() {

    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try {
            NtfyService.start(ctx)
        } catch (e: IllegalStateException) {
            Log.w("CrocoPush", "listener not started after ${intent.action}: ${e.message}")
        }
    }
}
