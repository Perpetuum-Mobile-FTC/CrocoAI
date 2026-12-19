package tech.perpetuummobile.crocoai.recorder

import org.junit.Assert.assertEquals
import org.junit.Test

class RecorderCommandTest {

    @Test
    fun notificationStopActionStopsWhateverTheExtras() {
        assertEquals(RecorderCommand.STOP, recorderCommand(RecorderService.ACTION_STOP, sessionExtra = null))
        assertEquals(RecorderCommand.STOP, recorderCommand(RecorderService.ACTION_STOP, sessionExtra = "s1"))
    }

    @Test
    fun startNeedsASession() {
        assertEquals(RecorderCommand.START, recorderCommand(null, sessionExtra = "s1"))
        // system restart with a null intent, or anything unexpected: nothing to record
        assertEquals(RecorderCommand.IGNORE, recorderCommand(null, sessionExtra = null))
        assertEquals(RecorderCommand.IGNORE, recorderCommand("other", sessionExtra = null))
    }
}
