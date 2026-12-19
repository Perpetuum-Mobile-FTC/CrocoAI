package tech.perpetuummobile.crocoai.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NtfyParserTest {

    // Shape published by app/src/services/push/ntfy.js, as returned by the real server.
    private val message = """{"id":"Hs8KlCOEauZB","time":1792704775,"expires":1792747975,"event":"message",""" +
        """"topic":"cro_abc","title":"Sarcină nouă","message":"Ai o sarcină nouă","priority":4,""" +
        """"tags":["badge:3"],"click":"https://crocoai.perpetuummobile.tech/sarcini"}"""

    @Test
    fun parsesMessageEvent() {
        assertEquals(
            NtfyMessage(
                id = "Hs8KlCOEauZB",
                title = "Sarcină nouă",
                message = "Ai o sarcină nouă",
                click = "https://crocoai.perpetuummobile.tech/sarcini",
                badge = 3,
            ),
            NtfyParser.parse(message),
        )
    }

    @Test
    fun ignoresOpenAndKeepaliveEvents() {
        assertNull(NtfyParser.parse("""{"id":"a1","time":1,"event":"open","topic":"cro_abc"}"""))
        assertNull(NtfyParser.parse("""{"id":"a2","time":2,"event":"keepalive","topic":"cro_abc"}"""))
    }

    @Test
    fun ignoresBlankAndMalformedLines() {
        assertNull(NtfyParser.parse(""))
        assertNull(NtfyParser.parse("   "))
        assertNull(NtfyParser.parse("not json"))
        assertNull(NtfyParser.parse("""{"event":"message","title":"x"}""")) // no id: can't de-duplicate
    }

    @Test
    fun optionalFieldsDefault() {
        assertEquals(
            NtfyMessage(id = "m1", title = "CrocoAI", message = "", click = null, badge = null),
            NtfyParser.parse("""{"id":"m1","time":1,"event":"message","topic":"cro_abc"}"""),
        )
        assertEquals(
            NtfyMessage(id = "m2", title = "CrocoAI", message = "x", click = null, badge = null),
            NtfyParser.parse("""{"id":"m2","event":"message","title":null,"message":"x","click":null,"tags":[]}"""),
        )
    }

    @Test
    fun badgeOnlyFromValidBadgeTag() {
        fun badge(tags: String) = NtfyParser.parse("""{"id":"m","event":"message","tags":$tags}""")?.badge
        assertEquals(0, badge("""["badge:0"]"""))
        assertEquals(12, badge("""["other","badge:12"]"""))
        assertNull(badge("""["badge:-1"]"""))
        assertNull(badge("""["badge:abc"]"""))
        assertNull(badge("""["badges:3"]"""))
    }

    @Test
    fun streamUrlWithSince() {
        val base = "https://crocoai-push.perpetuummobile.tech"
        assertEquals("$base/cro_abc/json", NtfyParser.streamUrl(base, "cro_abc", null))
        assertEquals("$base/cro_abc/json?since=Hs8KlCOEauZB", NtfyParser.streamUrl("$base/", "cro_abc", "Hs8KlCOEauZB"))
        assertEquals("$base/cro_abc/json?since=1792704775", NtfyParser.streamUrl(base, "cro_abc", "1792704775"))
    }
}
