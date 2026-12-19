package tech.perpetuummobile.crocoai.recorder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SegmentFilesTest {

    @get:Rule val tmp = TemporaryFolder()

    private fun files() = SegmentFiles(tmp.root)

    private fun write(f: SegmentFiles, sid: String, seq: Int) = f.partFile(sid, seq).writeBytes(byteArrayOf(1, 2, 3))

    @Test
    fun sessionIdIsTimeOrderedAndSafe() {
        val a = SegmentFiles.newSessionId(1_792_000_000_000)
        val b = SegmentFiles.newSessionId(1_792_000_000_001)
        assertTrue(SegmentFiles.isSessionId(a))
        assertTrue(a.startsWith("1792000000000-"))
        assertTrue(a < b)
    }

    @Test
    fun partFilesAreNotPendingUntilClosed() {
        val f = files()
        write(f, "s1", 0)
        write(f, "s1", 1)
        assertEquals(File(tmp.root, "recordings/s1/0.part.m4a"), f.partFile("s1", 0))
        assertTrue(f.closed().isEmpty())
        val seg = f.close("s1", 0)
        assertEquals(Segment("s1", 0, "recordings/s1/0.m4a"), seg)
        assertTrue(File(tmp.root, "recordings/s1/0.m4a").isFile)
        assertEquals(listOf(seg), f.closed())
    }

    @Test
    fun pendingIsSortedBySessionThenSeqAndIgnoresStrayFiles() {
        val f = files()
        for (seq in listOf(10, 2, 0)) { write(f, "2000-b", seq); f.close("2000-b", seq) }
        write(f, "1000-a", 5); f.close("1000-a", 5)
        File(tmp.root, "recordings/2000-b/notes.txt").writeText("x")
        File(tmp.root, "recordings/2000-b/007.m4a").writeText("x")
        File(tmp.root, "recordings/bad id").mkdirs()
        File(tmp.root, "recordings/bad id/0.m4a").writeText("x")
        assertEquals(
            listOf("1000-a" to 5, "2000-b" to 0, "2000-b" to 2, "2000-b" to 10),
            f.closed().map { it.sessionId to it.seq },
        )
    }

    @Test
    fun closeOfMissingPartReturnsNull() {
        assertNull(files().close("s1", 3))
    }

    @Test
    fun resolveAcceptsOnlyClosedSegmentPaths() {
        val f = files()
        assertEquals(File(tmp.root, "recordings/s1/12.m4a"), f.resolve("recordings/s1/12.m4a"))
        assertNotNull(f.resolve("recordings/1792000000000-abc123/100000.m4a"))
        for (bad in listOf(
            null, "", "../../x", "/etc/passwd", "recordings/../x/0.m4a", "recordings/s1/../0.m4a",
            "recordings/s1/0.part.m4a", "recordings/s1/01.m4a", "recordings/s1/100001.m4a", "recordings//0.m4a",
            "recordings/s 1/0.m4a", "recordings/s1/0.m4a/x", "other/s1/0.m4a", "recordings/s1/0.mp3",
        )) {
            assertNull("accepted $bad", f.resolve(bad))
        }
    }

    @Test
    fun removeDeletesFileAndEmptySessionFolderUnlessActive() {
        val f = files()
        write(f, "old", 0); f.close("old", 0)
        write(f, "live", 0); f.close("live", 0)
        f.remove(f.resolve("recordings/old/0.m4a")!!, activeSession = "live")
        f.remove(f.resolve("recordings/live/0.m4a")!!, activeSession = "live")
        assertFalse(File(tmp.root, "recordings/old").exists())
        assertTrue(File(tmp.root, "recordings/live").isDirectory)
        f.remove(f.resolve("recordings/live/9.m4a")!!, activeSession = null) // already gone: no error
        assertFalse(File(tmp.root, "recordings/live").exists())
    }

    @Test
    fun discardUnfinishedDropsKilledPartsButKeepsActiveSessionAndClosedSegments() {
        val f = files()
        write(f, "killed", 0); f.close("killed", 0)
        write(f, "killed", 1) // being written when the process died
        write(f, "gone", 0)
        write(f, "live", 4)
        f.discardUnfinished(activeSession = "live")
        assertEquals(listOf(Segment("killed", 0, "recordings/killed/0.m4a")), f.closed())
        assertFalse(File(tmp.root, "recordings/killed/1.part.m4a").exists())
        assertFalse(File(tmp.root, "recordings/gone").exists())
        assertTrue(File(tmp.root, "recordings/live/4.part.m4a").exists())
    }
}
