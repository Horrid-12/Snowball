package com.howwid.snowball

import org.junit.Assert.assertEquals
import org.junit.Test

class IslandNumberTest {
    @Test
    fun `json numbers convert to long regardless of runtime type`() {
        assertEquals(1500000L, asLong(1500000, -1L))
        assertEquals(1500000L, asLong(1500000L, -1L))
        assertEquals(1500000L, asLong(1500000.9, -1L))
        assertEquals(-1L, asLong(null, -1L))
        assertEquals(-1L, asLong("1500000", -1L))
    }

    @Test
    fun `timestamp math drives remaining and progress without interval drift`() {
        val now = 1_000_000L
        val session = LiveSession(
            kind = "deepWork",
            title = "CS",
            screen = "timer",
            targetMs = 1_200_000L,
            expectedEndAt = now + 1_000_000L,
            pausedRemainingMs = 0L,
            paused = false
        )

        assertEquals(1_000_000L, session.remainingAt(now))
        assertEquals(16, session.progressAt(session.remainingAt(now)))

        session.expectedEndAt = now + 200_000L
        assertEquals(200_000L, session.remainingAt(now))
        assertEquals(83, session.progressAt(session.remainingAt(now)))

        session.paused = true
        session.pausedRemainingMs = 300_000L
        assertEquals(300_000L, session.remainingAt(now + 60_000L))
        assertEquals(75, session.progressAt(session.remainingAt(now)))
    }
}
