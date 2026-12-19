package tech.perpetuummobile.crocoai.recorder

import java.io.File
import kotlin.random.Random

/** A closed segment, as pending() and the `segment` event report it; [path] is relative to the files dir. */
data class Segment(val sessionId: String, val seq: Int, val path: String)

/**
 * `<filesDir>/recordings/<sessionId>/<seq>.m4a`; `<seq>.part.m4a` while MediaRecorder writes it (a file cut by a
 * process kill has no moov atom and is unplayable, so only renamed files are ever listed). Plain java.io: JVM-tested.
 */
class SegmentFiles(filesDir: File) {

    private val root = File(filesDir, "recordings")

    fun partFile(sessionId: String, seq: Int): File {
        val dir = File(root, sessionId)
        dir.mkdirs()
        return File(dir, "$seq.part.m4a")
    }

    /** `<seq>.part.m4a` -> `<seq>.m4a`; from now on pending() lists it. */
    fun close(sessionId: String, seq: Int): Segment? {
        val dir = File(root, sessionId)
        val part = File(dir, "$seq.part.m4a")
        if (!part.isFile || !part.renameTo(File(dir, "$seq.m4a"))) return null
        return Segment(sessionId, seq, "recordings/$sessionId/$seq.m4a")
    }

    fun closed(): List<Segment> {
        val out = ArrayList<Segment>()
        for (dir in root.listFiles().orEmpty()) {
            if (!dir.isDirectory || !isSessionId(dir.name)) continue
            for (name in dir.list().orEmpty()) {
                val seq = closedSeq(name) ?: continue
                out.add(Segment(dir.name, seq, "recordings/${dir.name}/$name"))
            }
        }
        return out.sortedWith(compareBy<Segment>({ it.sessionId }, { it.seq }))
    }

    /** Only `recordings/<sessionId>/<seq>.m4a` (what pending() / the event hand out): nothing else is readable. */
    fun resolve(path: String?): File? {
        val parts = path?.split("/") ?: return null
        if (parts.size != 3 || parts[0] != "recordings" || !isSessionId(parts[1]) || closedSeq(parts[2]) == null) return null
        return File(File(root, parts[1]), parts[2])
    }

    /** Deletes the file, and its session folder once empty (unless it is the session being recorded). */
    fun remove(file: File, activeSession: String?) {
        file.delete()
        val dir = file.parentFile ?: return
        if (dir.name != activeSession && dir.list()?.isEmpty() == true) dir.delete()
    }

    /** Unfinished segments of sessions no longer recording (process killed), and folders that end up empty. */
    fun discardUnfinished(activeSession: String?) {
        for (dir in root.listFiles().orEmpty()) {
            if (!dir.isDirectory || dir.name == activeSession) continue
            dir.listFiles()?.filter { it.name.endsWith(PART_SUFFIX) }?.forEach { it.delete() }
            if (dir.list()?.isEmpty() == true) dir.delete()
        }
    }

    companion object {
        const val MAX_SEQ = 100_000 // the server ignores higher seqs
        private const val PART_SUFFIX = ".part.m4a"
        private val SESSION_ID = Regex("^[A-Za-z0-9-]{1,64}$")
        private val CLOSED = Regex("^(0|[1-9][0-9]{0,5})\\.m4a$")

        /** `<epoch ms>-<6 hex>`: sorts by start time (native.js uploads leftovers session by session). */
        fun newSessionId(nowMs: Long = System.currentTimeMillis(), random: Random = Random.Default): String =
            "$nowMs-" + random.nextInt(0x1000000).toString(16).padStart(6, '0')

        fun isSessionId(s: String): Boolean = SESSION_ID.matches(s)

        /** "12.m4a" -> 12; part files, "012.m4a", seq > [MAX_SEQ] and other names -> null. */
        fun closedSeq(name: String): Int? =
            CLOSED.find(name)?.groupValues?.get(1)?.toInt()?.takeIf { it <= MAX_SEQ }
    }
}
