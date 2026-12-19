package tech.perpetuummobile.crocoai.push

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import tech.perpetuummobile.crocoai.MainActivity
import tech.perpetuummobile.crocoai.R
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Foreground service holding the ntfy stream of this device's topic (Android push without Google services).
 * Type remoteMessaging: no runtime limit (unlike dataSync on Android 15) and startable from BOOT_COMPLETED.
 */
class NtfyService : Service() {

    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        // ntfy sends a keepalive every 45 s: two missed ones mean a dead connection (NAT drop, network switch).
        .readTimeout(2, TimeUnit.MINUTES)
        .build()
    private val stream = NtfyStream(http)
    private val seen = LinkedHashSet<String>()

    @Volatile private var running = false
    private val lock = Any()
    private var worker: Thread? = null // guarded by lock
    private var lastStartId = 0 // guarded by lock
    @Volatile private var aliveWritten = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // startForegroundService() requires startForeground() even when there turns out to be nothing to do.
        val foreground = try {
            goForeground()
            true
        } catch (e: IllegalStateException) {
            // ForegroundServiceStartNotAllowedException (Android 12+): background start, e.g. a sticky restart while
            // the app isn't battery-exempt. Not sticky, or it would crash-loop; the heartbeat worker / next app open restart it.
            Log.w(TAG, "foreground not allowed: ${e.message}")
            false
        }
        synchronized(lock) { // the stream thread decides under the same lock whether to stop (listen())
            lastStartId = startId
            val action = startAction(
                foreground = foreground,
                configured = PushStore.load(this) != null,
                listening = worker?.isAlive == true,
                reconnect = intent?.action == ACTION_RECONNECT,
            )
            when (action) {
                StartAction.STOP -> {
                    stopSelf(startId)
                    return START_NOT_STICKY
                }
                StartAction.LISTEN -> {
                    running = true
                    spawn()
                }
                StartAction.RECONNECT -> {
                    // new topic from start(): abort the stream or the backoff sleep, the loop reconnects with it
                    stream.cancel()
                    worker?.interrupt()
                }
                StartAction.KEEP -> Unit
            }
        }
        return START_STICKY // killed for memory -> the system restarts it (intent = null, config from prefs)
    }

    private fun spawn() {
        worker = Thread(::listen, "ntfy-stream").apply { start() }
    }

    override fun onDestroy() {
        running = false
        stream.cancel()
        synchronized(lock) { worker?.interrupt() }
        super.onDestroy()
    }

    private fun goForeground() {
        val n = NotificationCompat.Builder(this, CHANNEL_CONNECTION)
            .setSmallIcon(R.drawable.ic_stat_crocoai)
            .setContentTitle("CrocoAI conectat")
            .setOngoing(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openApp(this, null, 0))
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(ID_CONNECTION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        } else {
            startForeground(ID_CONNECTION, n)
        }
    }

    /** Stream, reconnecting with backoff 2 s -> 60 s (reset once the server accepts a connection). */
    private fun listen() {
        var backoff = MIN_BACKOFF_MS
        var rejected: PushConfig? = null // a config whose URL can't be used
        while (running) {
            val cfg = PushStore.load(this) ?: break
            try {
                val url = NtfyParser.streamUrl(cfg.url, cfg.topic, PushStore.since(this))
                stream.read(url, onOpen = { backoff = MIN_BACKOFF_MS; markAlive(force = true) }, onLine = ::markAlive, onMessage = ::deliver)
            } catch (e: IOException) {
                if (running) Log.i(TAG, "ntfy stream: ${e.message}")
            } catch (e: IllegalArgumentException) {
                Log.w(TAG, "ntfy url rejected: ${e.message}")
                rejected = cfg
                break
            }
            if (!running) break
            if (!backoffSleep(backoff)) { // interrupted: RECONNECT (new config) or onDestroy (running = false)
                backoff = MIN_BACKOFF_MS
                continue
            }
            backoff = (backoff * 2).coerceAtMost(MAX_BACKOFF_MS)
        }
        synchronized(lock) {
            if (worker === Thread.currentThread()) worker = null
            val cfg = PushStore.load(this)
            when (listenEnd(running, configured = cfg != null && cfg != rejected)) {
                ListenEnd.RELISTEN -> spawn() // a start() saved a new config meanwhile
                ListenEnd.STOP -> stopSelf(lastStartId) // no-op if a newer start() arrived after this decision
                ListenEnd.DONE -> Unit
            }
        }
    }

    /** The stream proved alive (HeartbeatWorker reads it); written on connect, then at most every 30 s. */
    private fun markAlive(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - aliveWritten < 30_000) return
        aliveWritten = now
        PushStore.setAliveAt(this, now)
    }

    private fun deliver(m: NtfyMessage) {
        if (!seen.add(m.id)) return
        if (seen.size > MAX_SEEN) seen.remove(seen.first())
        PushStore.setLastId(this, m.id)
        val nid = m.id.hashCode().let { if (it == ID_CONNECTION) it + 1 else it }
        val n = NotificationCompat.Builder(this, CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_crocoai)
            .setContentTitle(m.title)
            .setContentText(m.message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(m.message))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(openApp(this, m.click, nid))
            .apply { m.badge?.let { setNumber(it) } }
            .build()
        try {
            NotificationManagerCompat.from(this).notify(nid, n)
        } catch (e: SecurityException) {
            Log.w(TAG, "POST_NOTIFICATIONS denied") // Android 13+ permission revoked after start()
        }
    }

    companion object {
        private const val TAG = "CrocoPush"
        const val CHANNEL_CONNECTION = "conexiune"
        const val CHANNEL_MESSAGES = "notificari"
        /** MainActivity extra: the `click` URL of the tapped notification. */
        const val EXTRA_LINK = "tech.perpetuummobile.crocoai.push.LINK"
        private const val ACTION_RECONNECT = "tech.perpetuummobile.crocoai.push.RECONNECT"
        private const val ID_CONNECTION = 1
        private const val MIN_BACKOFF_MS = 2_000L
        private const val MAX_BACKOFF_MS = 60_000L
        private const val MAX_SEEN = 200

        fun createChannels(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_CONNECTION, "Conexiune", NotificationManager.IMPORTANCE_MIN).apply {
                    setShowBadge(false)
                },
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_MESSAGES, "Notificări", NotificationManager.IMPORTANCE_HIGH),
            )
        }

        /** Starts (or keeps) the listener when a config exists. Throws if Android forbids a background start. */
        fun start(ctx: Context, reconnect: Boolean = false) {
            if (PushStore.load(ctx) == null) return
            createChannels(ctx)
            val i = Intent(ctx, NtfyService::class.java)
            if (reconnect) i.action = ACTION_RECONNECT
            ContextCompat.startForegroundService(ctx, i)
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, NtfyService::class.java))
        }

        private fun openApp(ctx: Context, link: String?, requestCode: Int): PendingIntent {
            val i = Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .apply { if (link != null) putExtra(EXTRA_LINK, link) }
            return PendingIntent.getActivity(
                ctx,
                requestCode,
                i,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }
    }
}
