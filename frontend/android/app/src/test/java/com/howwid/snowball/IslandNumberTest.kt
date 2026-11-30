package com.howwid.snowball

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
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
            key = "deepWork:cs",
            kind = "deepWork",
            sessionId = "cs",
            title = "CS",
            screen = "timer",
            targetMs = 1_200_000L,
            expectedEndAt = now + 1_000_000L,
            pausedRemainingMs = 0L,
            startedAtWallMs = now - 200_000L,
            pausedElapsedMs = 0L,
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

    @Test
    fun `open-ended session tracks wall-clock elapsed time`() {
        val now = 2_000_000L
        val session = LiveSession(
            key = "deepWork:cs",
            kind = "deepWork",
            sessionId = "cs",
            title = "CS",
            screen = "timer",
            targetMs = 0L,
            expectedEndAt = now,
            pausedRemainingMs = 0L,
            startedAtWallMs = now - 45_000L,
            pausedElapsedMs = 0L,
            paused = false
        )

        assertEquals(45_000L, session.elapsedAt(now))
        assertEquals(75_000L, session.elapsedAt(now + 30_000L))

        session.paused = true
        session.pausedElapsedMs = 75_000L
        assertEquals(75_000L, session.elapsedAt(now + 120_000L))
        assertEquals(75L, session.displaySeconds(now + 120_000L))
    }

    @Test
    fun `1s tick alignment avoids skipped or doubled seconds`() {
        val start = 5_000_000L
        val openEnded = LiveSession(
            key = "deepWork:open",
            kind = "deepWork",
            sessionId = "open",
            title = "CS",
            screen = "timer",
            targetMs = 0L,
            expectedEndAt = start,
            pausedRemainingMs = 0L,
            startedAtWallMs = start,
            pausedElapsedMs = 0L,
            paused = false
        )
        assertEquals(0L, openEnded.displaySeconds(start))
        assertEquals(1_025L, openEnded.nextTickDelayMs(start))
        assertEquals(1L, openEnded.displaySeconds(start + 1_025L))
        assertEquals(1_000L, openEnded.nextTickDelayMs(start + 1_025L))
        // 10 ms early Handler wake-up still shows the intended second.
        assertEquals(2L, openEnded.displaySeconds(start + 2_015L))

        val timed = LiveSession(
            key = "deepWork:timed",
            kind = "deepWork",
            sessionId = "timed",
            title = "CS",
            screen = "timer",
            targetMs = 1_500_000L,
            expectedEndAt = start + 1_500_000L,
            pausedRemainingMs = 0L,
            startedAtWallMs = start,
            pausedElapsedMs = 0L,
            paused = false
        )
        assertEquals(1500L, timed.displaySeconds(start))
        assertEquals(1_025L, timed.nextTickDelayMs(start))
        assertEquals(1499L, timed.displaySeconds(start + 1_025L))
        assertEquals(1_000L, timed.nextTickDelayMs(start + 1_025L))
    }

    @Test
    fun `concurrent deep work timers receive distinct notification ids`() {
        val id1 = IslandSessionStore.idFor("deepWork:s1", "deepWork")
        val id2 = IslandSessionStore.idFor("deepWork:s2", "deepWork")
        val id3 = IslandSessionStore.idFor("deepWork:s3", "deepWork")
        assertEquals(2401, id1)
        assertNotEquals(id1, id2)
        assertNotEquals(id2, id3)
        assertNotEquals(id1, id3)
        assertEquals(id2, IslandSessionStore.idFor("deepWork:s2", "deepWork"))

        IslandSessionStore.releaseId("deepWork:s1")
        IslandSessionStore.releaseId("deepWork:s2")
        IslandSessionStore.releaseId("deepWork:s3")
    }
}
