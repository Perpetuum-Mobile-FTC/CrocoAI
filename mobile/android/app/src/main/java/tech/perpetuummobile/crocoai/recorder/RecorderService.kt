package tech.perpetuummobile.crocoai.recorder

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import tech.perpetuummobile.crocoai.MainActivity
import tech.perpetuummobile.crocoai.R

/**
 * Foreground service (type microphone) recording one MediaRecorder per segment (AAC mono 44.1 kHz 64 kbps .m4a),
 * rotated every segmentSeconds, so the meeting keeps recording with the screen locked and after the app is swiped
 * away (the page reattaches through status(); "Oprește" on the notification stops it). Not sticky: Android 14+
 * forbids starting a microphone service from the background, and a killed session leaves its closed segments
 * on disk for pending(). Recorder state is touched only under the instance lock.
 */
class RecorderService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private val rotateTask = Runnable { rotate() }
    private lateinit var files: SegmentFiles

    @Volatile private var sessionId: String? = null
    private var segmentMs = DEFAULT_SEGMENT_MS
    private var nextSeq = 0
    private var recorder: MediaRecorder? = null
    private var recorderSeq = 0

    override fun onCreate() {
        super.onCreate()
        files = SegmentFiles(filesDir)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val sid = intent?.getStringExtra(EXTRA_SESSION)
        when (recorderCommand(intent?.action, sid)) {
            RecorderCommand.STOP -> { // "Oprește" on the notification: close the segment, tell the page (it finalizes)
                val stopped = sessionId
                finish()
                if (stopped != null) onStopped?.invoke(stopped)
                return START_NOT_STICKY
            }
            RecorderCommand.IGNORE -> {
                if (sessionId == null) stopSelf()
                return START_NOT_STICKY
            }
            RecorderCommand.START -> Unit
        }
        if (sid == null || intent == null) return START_NOT_STICKY // START implies both
        val error = begin(sid, intent.getLongExtra(EXTRA_SEGMENT_MS, DEFAULT_SEGMENT_MS))
        val done = pendingStart
        pendingStart = null
        done?.invoke(error)
        if (error != null && sessionId == null) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        synchronized(this) {
            if (sessionId != null) finishSegment()
            sessionId = null
        }
        if (active === this) active = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    /** null when recording, else the reason (shown by the app as "Microfon indisponibil: ..."). */
    @Synchronized
    private fun begin(sid: String, ms: Long): String? {
        sessionId?.let { return if (it == sid) null else "Înregistrarea e deja pornită." }
        try {
            goForeground()
        } catch (e: RuntimeException) {
            // ForegroundServiceStartNotAllowedException (app not in the foreground) or SecurityException (no RECORD_AUDIO)
            Log.w(TAG, "foreground refused: ${e.message}")
            return "Android nu permite înregistrarea acum (${e.javaClass.simpleName})."
        }
        sessionId = sid
        segmentMs = ms
        nextSeq = 0
        return try {
            startSegment()
            active = this
            null
        } catch (e: Exception) {
            Log.w(TAG, "first segment failed", e)
            sessionId = null
            "Microfonul nu poate porni (folosit de altă aplicație?)."
        }
    }

    /** Closes the last segment (its event fires before this returns) and stops the service. */
    @Synchronized
    fun finish() {
        if (sessionId != null) finishSegment()
        sessionId = null
        if (active === this) active = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    @Synchronized
    private fun rotate() {
        if (sessionId == null) return
        finishSegment()
        try {
            startSegment()
        } catch (e: Exception) {
            Log.w(TAG, "segment $nextSeq did not start, retrying", e)
            handler.postDelayed(rotateTask, RETRY_MS)
        }
    }

    private fun startSegment() {
        val sid = sessionId ?: return
        val seq = nextSeq
        check(seq <= SegmentFiles.MAX_SEQ) { "too many segments" }
        val file = files.partFile(sid, seq)
        val r = newRecorder()
        try {
            r.setOutputFile(file.absolutePath)
            r.prepare()
            r.start()
        } catch (e: Exception) {
            r.release()
            file.delete()
            throw e
        }
        recorder = r
        recorderSeq = seq
        nextSeq = seq + 1
        handler.postDelayed(rotateTask, segmentMs)
    }

    @Suppress("DEPRECATION") // MediaRecorder() is the only constructor below API 31
    private fun newRecorder(): MediaRecorder {
        val r = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(this) else MediaRecorder()
        r.setAudioSource(MediaRecorder.AudioSource.MIC)
        r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        r.setAudioChannels(1)
        r.setAudioSamplingRate(44_100)
        r.setAudioEncodingBitRate(64_000)
        r.setOnErrorListener { mr, what, extra ->
            Log.w(TAG, "MediaRecorder error $what/$extra: new segment")
            handler.post { synchronized(this) { if (recorder === mr) rotate() } }
        }
        return r
    }

    /** Stops the current recorder and publishes the segment (rename + event); one without audio is deleted. */
    private fun finishSegment() {
        handler.removeCallbacks(rotateTask)
        val r = recorder ?: return
        val sid = sessionId ?: return
        recorder = null
        val ok = try {
            r.stop()
            true
        } catch (e: RuntimeException) {
            false // stopped before any audio was encoded: the file is not valid
        }
        r.release()
        if (!ok) {
            files.partFile(sid, recorderSeq).delete()
            if (recorderSeq == nextSeq - 1) nextSeq = recorderSeq // nothing allocated after it: reuse the seq
            return
        }
        val seg = files.close(sid, recorderSeq) ?: return
        listener?.invoke(seg)
    }

    private fun goForeground() {
        createChannel(this)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, RecorderService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_crocoai)
            .setContentTitle("Înregistrare în curs")
            .setOngoing(true)
            .setUsesChronometer(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(open)
            .addAction(0, "Oprește", stop)
            .build()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type)
    }

    companion object {
        private const val TAG = "CrocoRecorder"
        private const val CHANNEL = "inregistrare"
        private const val NOTIFICATION_ID = 17870
        /** Notification action "Oprește". */
        const val ACTION_STOP = "tech.perpetuummobile.crocoai.recorder.STOP"
        private const val EXTRA_SESSION = "tech.perpetuummobile.crocoai.recorder.SESSION"
        private const val EXTRA_SEGMENT_MS = "tech.perpetuummobile.crocoai.recorder.SEGMENT_MS"
        private const val DEFAULT_SEGMENT_MS = 60_000L
        private const val RETRY_MS = 5_000L

        @Volatile private var active: RecorderService? = null

        /** Receives each closed segment (the plugin forwards it to JS as the `segment` event). */
        @Volatile var listener: ((Segment) -> Unit)? = null

        /** Receives the session stopped from the notification (the plugin forwards it as the `stopped` event). */
        @Volatile var onStopped: ((String) -> Unit)? = null

        @Volatile private var pendingStart: ((String?) -> Unit)? = null

        val sessionId: String? get() = active?.sessionId

        /** Starts recording; [done] gets null or the refusal reason. Throws if Android refuses the service start. */
        fun start(ctx: Context, sessionId: String, segmentMs: Long, done: (String?) -> Unit) {
            pendingStart = done
            val i = Intent(ctx, RecorderService::class.java)
                .putExtra(EXTRA_SESSION, sessionId)
                .putExtra(EXTRA_SEGMENT_MS, segmentMs)
            try {
                ContextCompat.startForegroundService(ctx, i)
            } catch (e: RuntimeException) {
                pendingStart = null
                throw e
            }
        }

        /** Synchronous: the last segment is closed (and announced) when this returns. */
        fun stop(ctx: Context) {
            active?.finish() ?: ctx.stopService(Intent(ctx, RecorderService::class.java))
        }

        private fun createChannel(ctx: Context) {
            ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "Înregistrare", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
            )
        }
    }
}
