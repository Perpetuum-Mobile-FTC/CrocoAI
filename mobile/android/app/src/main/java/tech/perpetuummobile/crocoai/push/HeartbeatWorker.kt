package tech.perpetuummobile.crocoai.push

import android.app.NotificationManager
import android.content.Context
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * "This phone still listens": POST heartbeatUrl with X-Device-Secret every ~15 min, but only while it is true (the
 * ntfy stream was alive in the last ALIVE_WINDOW_MS and notifications can be shown). Without it the server treats the
 * device as stale (rules.PUSH_ANDROID_STALE_MS) and falls back to WhatsApp. 404 = device deleted.
 */
class HeartbeatWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {

    override fun doWork(): Result {
        val cfg = PushStore.load(applicationContext) ?: return Result.success()
        // A listener killed by the system is brought back here (allowed in background once battery-exempt).
        try {
            NtfyService.start(applicationContext)
        } catch (e: IllegalStateException) {
            Log.i(TAG, "listener not restarted from background: ${e.message}")
        }
        val nm = NotificationManagerCompat.from(applicationContext)
        val channel = nm.getNotificationChannel(NtfyService.CHANNEL_MESSAGES)
        val channelOn = channel != null && channel.importance != NotificationManager.IMPORTANCE_NONE
        if (!heartbeatAllowed(PushStore.aliveAt(applicationContext), System.currentTimeMillis(), nm.areNotificationsEnabled(), channelOn)) {
            Log.i(TAG, "no heartbeat: listener not connected or notifications off")
            return Result.success()
        }
        val req = Request.Builder()
            .url(cfg.heartbeatUrl)
            .header("X-Device-Secret", cfg.secret)
            .post(ByteArray(0).toRequestBody())
            .build()
        return try {
            http.newCall(req).execute().use { res ->
                when {
                    res.isSuccessful -> Result.success()
                    res.code == 404 -> {
                        Log.i(TAG, "device unknown to the server: push off")
                        disablePush(applicationContext)
                        Result.success()
                    }
                    else -> Result.retry()
                }
            }
        } catch (e: IOException) {
            Result.retry()
        } catch (e: IllegalArgumentException) {
            Result.failure() // malformed heartbeatUrl
        }
    }

    companion object {
        private const val TAG = "CrocoPush"
        private const val WORK = "croco-push-heartbeat"
        private val http = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()

        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            // UPDATE keeps the running schedule; the secret is read from prefs on every run.
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, req)
        }

        fun cancel(ctx: Context) {
            WorkManager.getInstance(ctx).cancelUniqueWork(WORK)
        }
    }
}
