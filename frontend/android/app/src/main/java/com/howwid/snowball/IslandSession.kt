package com.howwid.snowball

import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.min

/** Capacitor JSON numbers arrive as Integer/Long/Double; getLong() only accepts Long. */
internal fun asLong(value: Any?, fallback: Long): Long = when (value) {
    is Number -> value.toLong()
    else -> fallback
}

/**
 * Platform-independent live session state. Every Island surface (vivo OriginOS,
 * Samsung Now Bar, OnePlus Live Alerts, standard notification) reads this model,
 * so timer math and lifecycle behaviour cannot drift between OEMs.
 */
internal data class LiveSession(
    val key: String,
    val kind: String,
    val sessionId: String,
    val title: String,
    val screen: String,
    val targetMs: Long,
    var expectedEndAt: Long,
    var pausedRemainingMs: Long,
    var startedAtWallMs: Long,
    var pausedElapsedMs: Long,
    var paused: Boolean,
    var revision: Int = 0,
    var lastPublishedSecond: Long = -1L,
    @Volatile var cancelled: Boolean = false,
    /** Set when the user dismisses/demotes the promoted Live Update; this session is not re-promoted. */
    @Volatile var liveUpdateDismissed: Boolean = false
) {
    fun remainingAt(now: Long): Long = if (paused) pausedRemainingMs else max(0L, expectedEndAt - now)

    fun elapsedAt(now: Long): Long = if (paused) pausedElapsedMs else max(0L, now - startedAtWallMs)

    fun progressAt(remaining: Long): Int? = if (targetMs > 0) {
        min(100, (max(0L, targetMs - remaining) * 100 / targetMs).toInt())
    } else null

    /** Displayed whole seconds; countdowns round up at boundaries, elapsed rounds with 50 ms grace. */
    fun displaySeconds(now: Long): Long = if (targetMs > 0) {
        val rem = remainingAt(now)
        if (rem <= 0L) 0L else (rem + 950L) / 1000L
    } else {
        (elapsedAt(now) + 50L) / 1000L
    }

    /** Aligns the 1-second Handler tick to the next second boundary so no second is skipped or doubled. */
    fun nextTickDelayMs(now: Long): Long = if (targetMs > 0) {
        val rem = remainingAt(now)
        if (rem <= 0L) 1000L else {
            val mod = rem % 1000L
            (if (mod <= 25L) mod + 1000L else mod) + 25L
        }
    } else {
        val mod = elapsedAt(now) % 1000L
        (1000L - mod) + 25L
    }
}

internal object IslandSessionStore {
    private const val ID_DEEP_WORK = 2401
    private const val ID_POMODORO_FOCUS = 2402
    private const val ID_POMODORO_BREAK = 2403
    private const val ID_ACTIVE_TASK = 2404
    private const val ID_DYNAMIC_START = 2410

    val lock = Any()
    val sessions = ConcurrentHashMap<String, LiveSession>()
    private val allocatedIds = ConcurrentHashMap<String, Int>()

    @Volatile
    var serviceRunning: Boolean = false

    fun activeIds(): Set<Int> = sessions.keys.map { idFor(it, sessions[it]?.kind) }.toSet()

    fun idFor(key: String?, kind: String? = null): Int {
        val effectiveKey = key?.takeIf { it.isNotBlank() } ?: kind ?: "deepWork"
        when (effectiveKey) {
            "deepWork" -> return ID_DEEP_WORK
            "pomodoroFocus" -> return ID_POMODORO_FOCUS
            "pomodoroBreak" -> return ID_POMODORO_BREAK
            "activeTask" -> return ID_ACTIVE_TASK
        }
        allocatedIds[effectiveKey]?.let { return it }
        synchronized(allocatedIds) {
            allocatedIds[effectiveKey]?.let { return it }
            val used = allocatedIds.values.toSet()
            var candidate = if (ID_DEEP_WORK !in used) ID_DEEP_WORK else ID_DYNAMIC_START
            while (candidate in used) candidate += 1
            allocatedIds[effectiveKey] = candidate
            return candidate
        }
    }

    fun releaseId(key: String) {
        allocatedIds.remove(key)
    }

    fun anyRunning(): LiveSession? = sessions.values.firstOrNull { !it.paused }
}
