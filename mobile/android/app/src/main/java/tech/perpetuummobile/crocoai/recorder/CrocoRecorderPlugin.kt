package tech.perpetuummobile.crocoai.recorder

import android.Manifest
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.IOException

/**
 * Meeting recorder in ~60 s segments (contract: app/public/js/native.js createNativeRecorder).
 *   start({ segmentSeconds }) -> { sessionId }   stop()   status() -> { recording, sessionId? }
 *   pending() -> { segments: [{ sessionId, seq, path }] } (closed only)   read({ path }) -> { base64 }   remove({ path })
 *   event segment { sessionId, seq, path } after each closed segment; event stopped { sessionId } after "Oprește"
 *   on the recording notification (the page uploads the rest and finalizes).
 */
@CapacitorPlugin(
    name = "CrocoRecorder",
    permissions = [Permission(alias = CrocoRecorderPlugin.MIC, strings = [Manifest.permission.RECORD_AUDIO])],
)
class CrocoRecorderPlugin : Plugin() {

    private lateinit var files: SegmentFiles
    private val onSegment: (Segment) -> Unit = { notifyListeners(EVENT_SEGMENT, toJs(it)) }
    private val onStopped: (String) -> Unit = { notifyListeners(EVENT_STOPPED, JSObject().put("sessionId", it)) }

    override fun load() {
        files = SegmentFiles(context.filesDir)
        files.discardUnfinished(RecorderService.sessionId) // segments cut by a process kill are unplayable
        RecorderService.listener = onSegment
        RecorderService.onStopped = onStopped
    }

    override fun handleOnDestroy() {
        if (RecorderService.listener === onSegment) RecorderService.listener = null
        if (RecorderService.onStopped === onStopped) RecorderService.onStopped = null
        super.handleOnDestroy()
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val seconds = call.getInt("segmentSeconds") ?: 60
        if (seconds !in 5..600) return call.reject("segmentSeconds must be between 5 and 600")
        if (getPermissionState(MIC) != PermissionState.GRANTED) return requestPermissionForAlias(MIC, call, "micResult")
        begin(call, seconds)
    }

    @PermissionCallback
    private fun micResult(call: PluginCall) {
        if (getPermissionState(MIC) != PermissionState.GRANTED) return call.reject("Permisiunea pentru microfon e refuzată.")
        begin(call, call.getInt("segmentSeconds") ?: 60)
    }

    private fun begin(call: PluginCall, seconds: Int) {
        if (RecorderService.sessionId != null) return call.reject("Înregistrarea e deja pornită.")
        val sid = SegmentFiles.newSessionId()
        try {
            RecorderService.start(context, sid, seconds * 1000L) { error ->
                if (error == null) call.resolve(JSObject().put("sessionId", sid)) else call.reject(error)
            }
        } catch (e: RuntimeException) {
            // ForegroundServiceStartNotAllowedException: Android 12+ refuses it while the app is in the background
            call.reject("Android nu permite înregistrarea acum (${e.javaClass.simpleName}).")
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        RecorderService.stop(context)
        call.resolve()
    }

    @PluginMethod
    fun status(call: PluginCall) {
        val sid = RecorderService.sessionId
        val out = JSObject().put("recording", sid != null)
        if (sid != null) out.put("sessionId", sid)
        call.resolve(out)
    }

    @PluginMethod
    fun pending(call: PluginCall) {
        val list = JSArray()
        for (seg in files.closed()) list.put(toJs(seg))
        call.resolve(JSObject().put("segments", list))
    }

    @PluginMethod
    fun read(call: PluginCall) {
        val file = files.resolve(call.getString("path")) ?: return call.reject("invalid path")
        try {
            call.resolve(JSObject().put("base64", Base64.encodeToString(file.readBytes(), Base64.NO_WRAP)))
        } catch (e: IOException) {
            call.reject("not found")
        }
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val file = files.resolve(call.getString("path")) ?: return call.reject("invalid path")
        files.remove(file, RecorderService.sessionId)
        call.resolve()
    }

    private fun toJs(seg: Segment) = JSObject().put("sessionId", seg.sessionId).put("seq", seg.seq).put("path", seg.path)

    companion object {
        const val MIC = "microphone"
        private const val EVENT_SEGMENT = "segment"
        private const val EVENT_STOPPED = "stopped"
    }
}
