package tech.perpetuummobile.crocoai.push

import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

/** A `message` event of the ntfy JSON stream (fields published by app/src/services/push/ntfy.js). */
data class NtfyMessage(
    val id: String,
    val title: String,
    val message: String,
    val click: String?,
    val badge: Int?,
)

/** Pure parsing of the ntfy `GET <url>/<topic>/json` stream (one JSON object per line). No Android APIs. */
object NtfyParser {

    /** The message of one stream line, or null for open/keepalive events, blank or malformed lines. */
    fun parse(line: String): NtfyMessage? {
        if (line.isBlank()) return null
        val o = try {
            JSONObject(line)
        } catch (e: JSONException) {
            return null
        }
        if (o.str("event") != "message") return null
        val id = o.str("id") ?: return null // de-duplication and `since` need it
        return NtfyMessage(
            id = id,
            title = o.str("title") ?: "CrocoAI",
            message = o.str("message") ?: "",
            click = o.str("click"),
            badge = badge(o),
        )
    }

    /** `<base>/<topic>/json`, with `since=<message id | unix time>` to get what was cached while disconnected. */
    fun streamUrl(base: String, topic: String, since: String?): String =
        base.toHttpUrl().newBuilder()
            .addPathSegment(topic)
            .addPathSegment("json")
            .apply { if (since != null) addQueryParameter("since", since) }
            .build()
            .toString()

    // optString() turns JSON null into "null"; absent/null/empty all mean "not set".
    private fun JSONObject.str(key: String): String? =
        if (isNull(key)) null else optString(key).ifEmpty { null }

    private fun badge(o: JSONObject): Int? {
        val tags = o.optJSONArray("tags") ?: return null
        return (0 until tags.length())
            .map { tags.optString(it) }
            .firstNotNullOfOrNull { tag -> tag.removePrefix("badge:").takeIf { it != tag }?.toIntOrNull() }
            ?.takeIf { it >= 0 }
    }
}

/** Blocking reader of one ntfy stream connection. Plain OkHttp, so it also runs in JVM tests. */
class NtfyStream(private val http: OkHttpClient) {

    @Volatile private var call: Call? = null

    /**
     * Reads [url] until the server closes the stream (returns) or the connection fails (throws).
     * [onOpen] runs once the server accepted the subscription, [onLine] for every line received (open, keepalive,
     * message: the connection is alive), [onMessage] for every message event.
     */
    @Throws(IOException::class)
    fun read(url: String, onOpen: () -> Unit, onLine: () -> Unit = {}, onMessage: (NtfyMessage) -> Unit) {
        val c = http.newCall(Request.Builder().url(url).build())
        call = c
        c.execute().use { res ->
            if (!res.isSuccessful) throw IOException("ntfy HTTP ${res.code}")
            onOpen()
            val source = res.body?.source() ?: throw IOException("ntfy: empty body")
            while (true) {
                val line = source.readUtf8Line() ?: break
                onLine()
                NtfyParser.parse(line)?.let(onMessage)
            }
        }
    }

    /** Aborts a [read] in progress from another thread (it then throws). */
    fun cancel() {
        call?.cancel()
    }
}
