package tech.perpetuummobile.crocoai.push

import android.content.Context
import android.content.SharedPreferences

/** What `CrocoPush.start()` received: the device's ntfy topic and heartbeat secret (app-private, no backup). */
data class PushConfig(val url: String, val topic: String, val heartbeatUrl: String, val secret: String)

object PushStore {
    private const val PREFS = "croco_push"
    private const val URL = "url"
    private const val TOPIC = "topic"
    private const val HEARTBEAT_URL = "heartbeat_url"
    private const val SECRET = "secret"
    private const val LAST_ID = "last_id"
    private const val SINCE = "since"
    private const val ALIVE_AT = "alive_at"

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(ctx: Context): PushConfig? {
        val p = prefs(ctx)
        return PushConfig(
            url = p.getString(URL, null) ?: return null,
            topic = p.getString(TOPIC, null) ?: return null,
            heartbeatUrl = p.getString(HEARTBEAT_URL, null) ?: return null,
            secret = p.getString(SECRET, null) ?: return null,
        )
    }

    /** A new topic starts from "now": messages published after registration but before the first connect still arrive. */
    fun save(ctx: Context, cfg: PushConfig) {
        prefs(ctx).edit().clear()
            .putString(URL, cfg.url)
            .putString(TOPIC, cfg.topic)
            .putString(HEARTBEAT_URL, cfg.heartbeatUrl)
            .putString(SECRET, cfg.secret)
            .putString(SINCE, (System.currentTimeMillis() / 1000).toString())
            .apply()
    }

    fun clear(ctx: Context) {
        prefs(ctx).edit().clear().apply()
    }

    /** `since` for the next connection: the last message id seen, else the registration time. */
    fun since(ctx: Context): String? = prefs(ctx).run { getString(LAST_ID, null) ?: getString(SINCE, null) }

    fun setLastId(ctx: Context, id: String) {
        prefs(ctx).edit().putString(LAST_ID, id).apply()
    }

    /** Last time the ntfy stream proved alive (any line received); 0 = never since this config was saved. */
    fun aliveAt(ctx: Context): Long = prefs(ctx).getLong(ALIVE_AT, 0L)

    fun setAliveAt(ctx: Context, ms: Long) {
        prefs(ctx).edit().putLong(ALIVE_AT, ms).apply()
    }
}

/** Device gone or push turned off: stop listening, stop the heartbeat, forget the topic and secret. */
fun disablePush(ctx: Context) {
    PushStore.clear(ctx)
    HeartbeatWorker.cancel(ctx)
    NtfyService.stop(ctx)
}
