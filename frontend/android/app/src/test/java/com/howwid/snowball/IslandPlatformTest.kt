package com.howwid.snowball

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IslandPlatformTest {

    @Test
    fun `vivo and iqoo keep OriginOS extras and never request Live Updates`() {
        for (manufacturer in listOf("vivo", "iQOO", "VIVO")) {
            val capabilities = IslandPlatforms.detect(
                sdkInt = 36,
                manufacturer = manufacturer,
                canPromote = true
            )
            assertEquals(IslandPlatform.VIVO_ORIGIN, capabilities.platform)
            assertTrue(capabilities.originOSExtras)
            assertFalse(capabilities.liveUpdates)
            assertTrue(IslandPlatforms.adapterFor(capabilities.platform) is VivoOriginAdapter)
        }
    }

    @Test
    fun `Samsung One UI 8 uses Now Bar only when the system can promote`() {
        val supported = IslandPlatforms.detect(sdkInt = 36, manufacturer = "samsung", canPromote = true)
        assertEquals(IslandPlatform.SAMSUNG_NOW_BAR, supported.platform)
        assertTrue(supported.liveUpdates)
        assertFalse(supported.originOSExtras)
        assertTrue(IslandPlatforms.adapterFor(supported.platform) is SamsungNowBarAdapter)

        val disabledByUser = IslandPlatforms.detect(sdkInt = 36, manufacturer = "samsung", canPromote = false)
        assertEquals(IslandPlatform.STANDARD, disabledByUser.platform)
        assertFalse(disabledByUser.liveUpdates)
        assertTrue(IslandPlatforms.adapterFor(disabledByUser.platform) is StandardNotificationAdapter)
    }

    @Test
    fun `OnePlus OxygenOS 16 uses Live Alerts, older OxygenOS falls back`() {
        val oxygenOS16 = IslandPlatforms.detect(sdkInt = 36, manufacturer = "OnePlus", canPromote = true)
        assertEquals(IslandPlatform.ONEPLUS_LIVE_ALERTS, oxygenOS16.platform)
        assertTrue(oxygenOS16.liveUpdates)
        assertTrue(IslandPlatforms.adapterFor(oxygenOS16.platform) is OnePlusLiveAlertsAdapter)

        val oxygenOS15 = IslandPlatforms.detect(sdkInt = 35, manufacturer = "OnePlus", canPromote = false)
        assertEquals(IslandPlatform.STANDARD, oxygenOS15.platform)
        assertFalse(oxygenOS15.liveUpdates)
    }

    @Test
    fun `other Android 16 devices use stock Live Updates and unsupported devices fall back`() {
        val pixel = IslandPlatforms.detect(sdkInt = 36, manufacturer = "Google", canPromote = true)
        assertEquals(IslandPlatform.ANDROID_LIVE_UPDATES, pixel.platform)
        assertTrue(pixel.liveUpdates)

        val older = IslandPlatforms.detect(sdkInt = 34, manufacturer = "Google", canPromote = false)
        assertEquals(IslandPlatform.STANDARD, older.platform)
        assertFalse(older.liveUpdates)
        assertFalse(older.originOSExtras)
    }

    @Test
    fun `status chip text is static only for paused clocks`() {
        val paused = spec(clock = "4:20", paused = true)
        assertEquals("4:20", PromotedLiveUpdateAdapter.chipText(paused))

        // Running clocks are driven by the chronometer; a static chip would freeze.
        assertNull(PromotedLiveUpdateAdapter.chipText(spec(clock = "4:20", paused = false)))
        // Chips are narrow; long clocks fall back to the system chronometer.
        assertNull(PromotedLiveUpdateAdapter.chipText(spec(clock = "12:34:56", paused = true)))
        assertNull(PromotedLiveUpdateAdapter.chipText(spec(clock = "", paused = true)))
    }

    @Test
    fun `promoted progress carries vivo accents without colorizing the card`() {
        val running = spec(paused = false, progress = 42)
        assertEquals(PromotedLiveUpdateAdapter.ACCENT_RUNNING, PromotedLiveUpdateAdapter.accentColor(running))
        val runningStyle = PromotedLiveUpdateAdapter.progressStyle(running)
        assertFalse(runningStyle.isProgressIndeterminate())
        assertEquals(42, runningStyle.getProgress())
        assertEquals(100, runningStyle.getProgressMax())
        assertEquals(PromotedLiveUpdateAdapter.ACCENT_RUNNING, runningStyle.getProgressSegments().single().getColor())

        val paused = spec(paused = true, progress = 120)
        assertEquals(PromotedLiveUpdateAdapter.ACCENT_PAUSED, PromotedLiveUpdateAdapter.accentColor(paused))
        val pausedStyle = PromotedLiveUpdateAdapter.progressStyle(paused)
        assertEquals(100, pausedStyle.getProgress())
        assertEquals(PromotedLiveUpdateAdapter.ACCENT_PAUSED, pausedStyle.getProgressSegments().single().getColor())

        val openEnded = spec(paused = false, progress = null)
        val openEndedStyle = PromotedLiveUpdateAdapter.progressStyle(openEnded)
        assertTrue(openEndedStyle.isProgressIndeterminate())
        assertEquals(1, openEndedStyle.getProgressSegments().size)
    }

    private fun spec(
        clock: String = "1:00",
        paused: Boolean = false,
        progress: Int? = null,
        operation: Int = IslandActivityPlugin.OP_UPDATE
    ) = IslandNotificationSpec(
        notificationId = 2401,
        key = "deepWork:test",
        kind = "deepWork",
        sessionId = "test",
        operation = operation,
        subject = "CS",
        status = if (paused) "Paused" else "Deep Work",
        clock = clock,
        progress = progress,
        paused = paused,
        revision = 1
    )
}
