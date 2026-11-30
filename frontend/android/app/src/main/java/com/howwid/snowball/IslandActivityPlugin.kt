package com.howwid.snowball

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Capacitor JSON numbers arrive as Integer/Long/Double; getLong() only accepts Long. */
internal fun asLong(value: Any?, fallback: Long): Long = when (value) {
    is Number -> value.toLong()
    else -> fallback
}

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
    var lastPublishedSecond: Long = -1L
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

    val sessions = ConcurrentHashMap<String, LiveSession>()
    private val allocatedIds = ConcurrentHashMap<String, Int>()

    @Volatile
    var serviceRunning: Boolean = false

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

internal object IslandNotifier {
    private const val TAG = "IslandNotifier"
    const val CHANNEL_ID = "snowball_live_activity"
    private const val EXTRA_OPEN = "snowball_island_open"
    private const val EXTRA_SCREEN = "snowball_target"
    const val EXTRA_KEY = "key"
    const val EXTRA_KIND = "kind"
    const val EXTRA_SESSION_ID = "sessionId"
    const val EXTRA_ACTION = "action"

    private const val SCENE = "TRAIN"
    // Official OriginOS 5/6 Atomic Island template ids:
    // 4 = Base (single card, no redundant secondary infos block)
    // 6 = Capsule text right-island (clock without duplicate right icon)
    private const val TEMPLATE_BASE = 4
    private const val TEMPLATE_CAPSULE = 6
    private const val SUB_INFO_ACTION_ICONS = 4
    private const val ACCENT_LIME = 0xFFE5FF64.toInt()
    private const val ACCENT_CORAL = 0xFFFF795C.toInt()
    private const val ACCENT_PURPLE = 0xFF8B5CF6.toInt()
    private const val CAPSULE_BG = 0xFF221D35.toInt()
    private const val CAPSULE_BG_PAUSED = 0xFF2D1A18.toInt()

    fun createChannel(manager: NotificationManager) {
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(CHANNEL_ID, "Live Activity", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Ongoing Deep Work Timer session"
            setSound(null, null)
            enableVibration(false)
        }
        manager.createNotificationChannel(channel)
    }

    fun publish(context: Context, session: LiveSession, operation: Int): Boolean {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
        createChannel(manager)
        return try {
            val id = IslandSessionStore.idFor(session.key, session.kind)
            manager.notify(id, buildForSession(context, session, operation, id))
            true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to post notification", e)
            false
        }
    }

    fun buildForSession(
        context: Context,
        session: LiveSession,
        operation: Int,
        notificationId: Int = IslandSessionStore.idFor(session.key, session.kind)
    ): Notification {
        val now = System.currentTimeMillis()
        val timed = session.targetMs > 0
        val clockMs = if (timed) session.remainingAt(now) else session.elapsedAt(now)
        val progress = if (timed) session.progressAt(clockMs) else null
        val displaySec = session.displaySeconds(now)
        session.lastPublishedSecond = displaySec
        val clock = formatSeconds(displaySec)
        val status = when {
            session.paused -> "Paused"
            timed -> "Deep Work"
            else -> "Elapsed"
        }
        val anchorMs = if (timed) session.expectedEndAt else session.startedAtWallMs
        val icon = Icon.createWithResource(context, R.mipmap.ic_launcher_foreground)
        return buildNotification(
            context = context,
            notificationId = notificationId,
            key = session.key,
            kind = session.kind,
            sessionId = session.sessionId,
            operation = operation,
            subject = session.title,
            status = status,
            clock = clock,
            progress = progress,
            icon = icon,
            screen = session.screen,
            paused = session.paused,
            revision = session.revision,
            timed = timed,
            anchorMs = anchorMs
        ).build()
    }

    fun buildEndNotification(context: Context, key: String, kind: String, revision: Int, notificationId: Int): Notification {
        val icon = Icon.createWithResource(context, R.mipmap.ic_launcher_foreground)
        return buildNotification(
            context = context,
            notificationId = notificationId,
            key = key,
            kind = kind,
            sessionId = "",
            operation = IslandActivityPlugin.OP_END,
            subject = "",
            status = "",
            clock = "",
            progress = null,
            icon = icon,
            revision = revision
        ).build()
    }

    private fun buildNotification(
        context: Context,
        notificationId: Int,
        key: String,
        kind: String,
        sessionId: String,
        operation: Int,
        subject: String,
        status: String,
        clock: String,
        progress: Int?,
        icon: Icon,
        screen: String = "timer",
        paused: Boolean = false,
        revision: Int = 0,
        timed: Boolean = false,
        anchorMs: Long = 0L
    ): NotificationCompat.Builder {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_OPEN, true)
            putExtra(EXTRA_SCREEN, screen)
        }
        val open = PendingIntent.getActivity(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val fallbackText = if (clock.isNotEmpty()) "$status · $clock" else status
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_foreground)
            .setContentTitle(subject)
            .setContentText(fallbackText)
            .setContentIntent(open)
            .setOngoing(operation != IslandActivityPlugin.OP_END)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setColor(ACCENT_PURPLE)
        if (!paused && operation != IslandActivityPlugin.OP_END && anchorMs > 0L) {
            builder.setWhen(anchorMs)
            builder.setUsesChronometer(true)
            builder.setChronometerCountDown(timed)
        }
        if (progress != null && operation != IslandActivityPlugin.OP_END) {
            builder.setProgress(100, progress, false)
        }
        if (operation != IslandActivityPlugin.OP_END) {
            val toggleAction = if (paused) "resume" to "Resume" else "pause" to "Pause"
            val toggleIcon = if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
            val baseReq = notificationId * 10
            builder.addAction(
                NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(context, toggleIcon),
                    toggleAction.second,
                    actionIntent(context, key, kind, sessionId, toggleAction.first, baseReq + 1)
                ).build()
            )
            builder.addAction(
                NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(context, android.R.drawable.ic_delete),
                    "Stop",
                    actionIntent(context, key, kind, sessionId, "stop", baseReq + 2)
                ).build()
            )
        }
        builder.addExtras(originExtras(context, notificationId, key, kind, sessionId, operation, subject, status, clock, progress, paused, revision, icon, open))
        return builder
    }

    // Explicit receiver class is required on Android 8+ (and when the manifest receiver
    // has no intent-filter); otherwise PendingIntent.getBroadcast silently drops it.
    private fun actionIntent(
        context: Context,
        key: String,
        kind: String,
        sessionId: String,
        action: String,
        requestCode: Int
    ): PendingIntent {
        val intent = Intent(context, IslandActionReceiver::class.java).apply {
            this.action = IslandActivityPlugin.ACTION_BROADCAST
            putExtra(EXTRA_KEY, key)
            putExtra(EXTRA_KIND, kind)
            putExtra(EXTRA_SESSION_ID, sessionId)
            putExtra(EXTRA_ACTION, action)
        }
        return PendingIntent.getBroadcast(
            context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun coloredText(text: String, color: Int): SpannableString = SpannableString(text).apply {
        setSpan(ForegroundColorSpan(color), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }

    /** Wire keys from OriginOS 5/6 Atomic Island spec; ignored silently by other ROMs. */
    private fun originExtras(
        context: Context,
        notificationId: Int,
        key: String,
        kind: String,
        sessionId: String,
        operation: Int,
        subject: String,
        status: String,
        clock: String,
        progress: Int?,
        paused: Boolean,
        revision: Int,
        icon: Icon,
        open: PendingIntent
    ): Bundle {
        val accent = if (paused) ACCENT_CORAL else ACCENT_LIME
        val capsuleBg = if (paused) CAPSULE_BG_PAUSED else CAPSULE_BG
        val coloredClock = coloredText(clock, accent)

        val extras = Bundle()
        extras.putInt("notification.superx.operation", operation)
        extras.putBoolean("notification.superx.showNotify", true)
        extras.putInt("notification.superx.template", TEMPLATE_BASE)
        extras.putString("notification.superx.scene", SCENE)
        extras.putInt("notification.superx.changedRecord", revision)
        extras.putParcelable("notification.superx.clickResp", open)

        // Base template (4): single card with icon, live clock in title, status in
        // content, and clickable Pause/Resume + Stop action icons on the right.
        val baseInfos = Bundle()
        val cardTitle = if (clock.isNotEmpty()) "$subject · $clock" else subject
        val cardStatus = if (progress != null) "$status · $progress%" else status
        baseInfos.putCharSequence("notification.superx.baseInfos.title", cardTitle)
        baseInfos.putCharSequence("notification.superx.baseInfos.content", cardStatus)
        baseInfos.putParcelable("notification.superx.baseInfos.icon", icon)
        if (operation != IslandActivityPlugin.OP_END) {
            val toggleAction = if (paused) "resume" else "pause"
            val toggleIcon = if (paused) R.drawable.island_action_play else R.drawable.island_action_pause
            val baseReq = notificationId * 10
            baseInfos.putInt("notification.superx.baseInfos.subInfo", SUB_INFO_ACTION_ICONS)
            baseInfos.putParcelableArrayList(
                "notification.superx.baseInfos.subImageList",
                arrayListOf(
                    Icon.createWithResource(context, toggleIcon),
                    Icon.createWithResource(context, R.drawable.island_action_stop)
                )
            )
            baseInfos.putParcelableArrayList(
                "notification.superx.baseInfos.subInfoClickRespList",
                arrayListOf(
                    actionIntent(context, key, kind, sessionId, toggleAction, baseReq + 1),
                    actionIntent(context, key, kind, sessionId, "stop", baseReq + 2)
                )
            )
        } else {
            baseInfos.putInt("notification.superx.baseInfos.subInfo", 0)
        }
        extras.putBundle("notification.superx.baseInfos", baseInfos)

        val capsule = Bundle()
        capsule.putInt("notification.superx.capsule.state", 1)
        capsule.putCharSequence("notification.superx.capsule.content", "$subject · $clock")
        extras.putBundle("notification.superx.capsule", capsule)

        extras.putBundle("notification.superx.infos", Bundle())

        val shortInfos = Bundle()
        shortInfos.putString("notification.superx.shortInfos.describeShort", subject)
        shortInfos.putString("notification.superx.shortInfos.coreInfoShort", clock)
        shortInfos.putParcelable("notification.superx.shortInfos.image", icon)
        extras.putBundle("notification.superx.shortInfos", shortInfos)

        // Collapsed island: left = icon + subject, right = clock capsule (no duplicate icon).
        val island = Bundle()
        island.putInt("island.superx.leftTemplate", 1)
        island.putInt("island.superx.rightTemplate", TEMPLATE_CAPSULE)
        val left = Bundle()
        left.putString("island.superx.leftInfo.content", subject)
        left.putParcelable("island.superx.leftInfo.icon", icon)
        island.putBundle("island.superx.leftInfo", left)
        val right = Bundle()
        right.putCharSequence("island.superx.rightInfo.capsuleContent", coloredClock)
        right.putInt("island.superx.rightInfo.capsuleBgColor", capsuleBg)
        island.putBundle("island.superx.rightInfo", right)
        extras.putBundle("notification.superx.island", island)
        return extras
    }

    internal fun formatSeconds(totalSeconds: Long): String {
        val total = max(0L, totalSeconds)
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = total % 60
        return if (hours > 0) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
    }
}

/**
 * Ongoing Snowball notification with optional vivo OriginOS "superx" extras.
 *
 * OriginOS extras are opaque to stock Android: unrecognised keys are ignored,
 * so the ordinary notification is the fallback on every device.
 */
@CapacitorPlugin(
    name = "IslandActivity",
    permissions = [Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS])]
)
class IslandActivityPlugin : Plugin() {

    companion object {
        private const val TAG = "IslandActivityPlugin"
        private const val EVENT_OPENED = "islandOpened"
        const val ACTION_BROADCAST = "com.howwid.snowball.ISLAND_ACTION"
        private const val EVENT_ACTION = "islandAction"
        private const val SCENE = "TRAIN"

        const val OP_CREATE = 0
        const val OP_UPDATE = 1
        const val OP_END = 2

        @Volatile
        private var instance: IslandActivityPlugin? = null
        private var pendingOpen = false
        private var pendingScreen = "timer"
        private var pendingAction: Triple<String, String, String>? = null

        /** Called by MainActivity for both the launch intent and onNewIntent. */
        @JvmStatic
        fun onOpenIntent(screen: String?) {
            pendingScreen = screen?.takeIf { it.isNotBlank() } ?: "timer"
            val plugin = instance
            if (plugin == null) pendingOpen = true else plugin.notifyOpened()
        }

        /** Broadcast entry point for notification actions. */
        @JvmStatic
        fun onNotificationAction(context: Context, key: String?, kind: String?, sessionId: String?, action: String?) {
            if (kind == null || action == null) return
            val effectiveKey = key?.takeIf { it.isNotBlank() } ?: kind
            val effectiveId = sessionId ?: ""
            handleNativeAction(context, effectiveKey, kind, action)
            val plugin = instance
            if (plugin == null) {
                pendingAction = Triple(kind, effectiveId, action)
            } else {
                plugin.notifyAction(kind, effectiveId, action)
            }
        }

        private fun handleNativeAction(context: Context, key: String, kind: String, action: String) {
            val now = System.currentTimeMillis()
            val session = IslandSessionStore.sessions[key]
            when (action) {
                "pause" -> if (session != null && !session.paused) {
                    session.pausedRemainingMs = session.remainingAt(now)
                    session.pausedElapsedMs = session.elapsedAt(now)
                    session.paused = true
                    session.revision += 1
                    instance?.cancelFallbackTicker(key)
                    IslandNotifier.publish(context, session, OP_UPDATE)
                    if (IslandSessionStore.serviceRunning) {
                        runCatching { IslandTickerService.refresh(context) }
                    }
                }
                "resume" -> if (session != null && session.paused) {
                    session.expectedEndAt = now + session.pausedRemainingMs
                    session.startedAtWallMs = now - session.pausedElapsedMs
                    session.paused = false
                    session.revision += 1
                    val started = runCatching {
                        IslandTickerService.start(context, key, OP_UPDATE)
                        true
                    }.getOrDefault(false)
                    if (!started) {
                        IslandNotifier.publish(context, session, OP_UPDATE)
                        instance?.scheduleFallbackTicker(key)
                    }
                }
                "stop" -> {
                    instance?.cancelFallbackTicker(key)
                    val previous = IslandSessionStore.sessions.remove(key)
                    val id = IslandSessionStore.idFor(key, kind)
                    val revision = (previous?.revision ?: 0) + 1
                    if (IslandSessionStore.serviceRunning) {
                        runCatching { IslandTickerService.refresh(context) }
                    }
                    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    if (manager != null) {
                        runCatching { manager.notify(id, IslandNotifier.buildEndNotification(context, key, kind, revision, id)) }
                        runCatching { manager.cancel(id) }
                    }
                    IslandSessionStore.releaseId(key)
                }
            }
        }
    }

    private var pendingOperation = OP_CREATE
    private val fallbackTickers = ConcurrentHashMap<String, Runnable>()
    private val handler = Handler(Looper.getMainLooper())

    override fun load() {
        super.load()
        instance = this
        if (pendingOpen) {
            pendingOpen = false
            notifyOpened()
        }
        pendingAction?.let {
            pendingAction = null
            notifyAction(it.first, it.second, it.third)
        }
    }

    override fun handleOnDestroy() {
        fallbackTickers.keys.forEach(::cancelFallbackTicker)
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    private fun notifyOpened() {
        val data = JSObject()
        data.put("screen", pendingScreen)
        notifyListeners(EVENT_OPENED, data, true)
    }

    private fun notifyAction(kind: String, sessionId: String, action: String) {
        val data = JSObject()
        data.put("kind", kind)
        data.put("id", sessionId)
        data.put("action", action)
        notifyListeners(EVENT_ACTION, data, true)
    }

    @PluginMethod
    fun startIslandActivity(call: PluginCall) = post(call, OP_CREATE)

    @PluginMethod
    fun updateIslandActivity(call: PluginCall) = post(call, OP_UPDATE)

    @PluginMethod
    fun endIslandActivity(call: PluginCall) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (manager == null) {
            call.reject("Notification manager unavailable")
            return
        }
        val kind = call.getString("kind") ?: "deepWork"
        val key = call.getString("key")?.takeIf { it.isNotBlank() } ?: kind
        val notificationId = IslandSessionStore.idFor(key, kind)
        cancelFallbackTicker(key)
        val previous = IslandSessionStore.sessions.remove(key)
        val revision = (previous?.revision ?: 0) + 1
        if (IslandSessionStore.serviceRunning) {
            runCatching { IslandTickerService.refresh(context) }
        }
        // Graceful OriginOS unmount: one final write with operation=2, then cancel.
        try {
            manager.notify(notificationId, IslandNotifier.buildEndNotification(context, key, kind, revision, notificationId))
        } catch (e: Exception) {
            Log.w(TAG, "End hint failed", e)
        }
        try {
            manager.cancel(notificationId)
        } catch (e: Exception) {
            Log.w(TAG, "Cancel failed", e)
        }
        IslandSessionStore.releaseId(key)
        call.resolve(JSObject().apply { put("ended", true) })
    }

    @PluginMethod
    fun checkPermission(call: PluginCall) {
        val result = JSObject()
        result.put("granted", notificationGranted())
        call.resolve(result)
    }

    @PermissionCallback
    fun permissionResult(call: PluginCall) {
        if (notificationGranted()) {
            post(call, pendingOperation)
            return
        }
        val result = JSObject()
        result.put("granted", false)
        result.put("posted", false)
        call.resolve(result)
    }

    private fun notificationGranted(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    private fun post(call: PluginCall, operation: Int) {
        if (!notificationGranted()) {
            pendingOperation = operation
            requestPermissionForAlias("notifications", call, "permissionResult")
            return
        }

        val kind = call.getString("kind")?.takeIf { it.isNotBlank() } ?: "deepWork"
        val sessionId = call.getString("id") ?: ""
        val key = call.getString("key")?.takeIf { it.isNotBlank() } ?: kind
        val subject = call.getString("title")?.takeIf { it.isNotBlank() }
            ?: call.getString("subject")?.takeIf { it.isNotBlank() }
            ?: "Deep Work"
        val screen = call.getString("screen") ?: "timer"
        val targetMs = max(0L, longValue(call, "durationMs", longValue(call, "targetMs", -1L)))
        val paused = call.getString("state") == "paused"
        val suppliedRemaining = longValue(call, "remainingMs", -1L)
        val expectedEndAt = longValue(call, "expectedEndAt", -1L)
        val elapsedMs = max(0L, longValue(call, "elapsedMs", 0L))
        val now = System.currentTimeMillis()
        val previous = IslandSessionStore.sessions[key]

        val rawStart = now - elapsedMs
        val rawEnd = if (expectedEndAt > 0) expectedEndAt else now + max(0L, suppliedRemaining)
        val stableStart = if (previous != null && !paused && !previous.paused && abs(previous.startedAtWallMs - rawStart) < 1_500L) {
            previous.startedAtWallMs
        } else {
            rawStart
        }
        val stableEnd = if (previous != null && !paused && !previous.paused && targetMs > 0 && abs(previous.expectedEndAt - rawEnd) < 1_500L) {
            previous.expectedEndAt
        } else {
            rawEnd
        }

        val session = LiveSession(
            key = key,
            kind = kind,
            sessionId = sessionId,
            title = subject,
            screen = screen,
            targetMs = targetMs,
            expectedEndAt = stableEnd,
            pausedRemainingMs = if (paused && suppliedRemaining >= 0) suppliedRemaining else (previous?.pausedRemainingMs ?: 0L),
            startedAtWallMs = stableStart,
            pausedElapsedMs = if (paused) elapsedMs else (previous?.pausedElapsedMs ?: elapsedMs),
            paused = paused,
            revision = if (operation == OP_CREATE) 0 else (previous?.revision ?: -1) + 1
        )
        IslandSessionStore.sessions[key] = session
        if (operation == OP_CREATE) registerScene()

        var posted = false
        if (paused) {
            cancelFallbackTicker(key)
            posted = IslandNotifier.publish(context, session, operation)
            if (IslandSessionStore.serviceRunning) {
                runCatching { IslandTickerService.refresh(context) }
            }
        } else {
            val startedService = runCatching {
                IslandTickerService.start(context, key, operation)
                true
            }.getOrElse { e ->
                Log.w(TAG, "Foreground ticker unavailable; falling back to in-process ticker", e)
                false
            }
            if (startedService) {
                cancelFallbackTicker(key)
                posted = IslandNotifier.publish(context, session, operation)
            } else {
                posted = IslandNotifier.publish(context, session, operation)
                if (!fallbackTickers.containsKey(key)) scheduleFallbackTicker(key)
            }
        }

        val result = JSObject()
        result.put("posted", posted)
        result.put("operation", operation)
        result.put("originExtrasApplied", true)
        call.resolve(result)
    }

    private fun scheduleFallbackTicker(key: String) {
        cancelFallbackTicker(key)
        val ticker = object : Runnable {
            override fun run() {
                val session = IslandSessionStore.sessions[key]
                if (session == null || session.paused) return
                val now = System.currentTimeMillis()
                session.revision += 1
                IslandNotifier.publish(context, session, OP_UPDATE)
                if (session.targetMs > 0 && session.remainingAt(now) <= 0L) return
                handler.postDelayed(this, session.nextTickDelayMs(now))
            }
        }
        fallbackTickers[key] = ticker
        val session = IslandSessionStore.sessions[key] ?: return
        handler.postDelayed(ticker, session.nextTickDelayMs(System.currentTimeMillis()))
    }

    private fun cancelFallbackTicker(key: String) {
        fallbackTickers.remove(key)?.let(handler::removeCallbacks)
    }

    /** Best-effort non-SDK hook; absence is normal and never affects fallback. */
    private fun registerScene() {
        runCatching {
            val method = NotificationManager::class.java.getMethod(
                "setSuperXInfosSceneList",
                MutableList::class.java,
                MutableList::class.java,
                MutableList::class.java,
                MutableList::class.java
            )
            method.invoke(
                context.getSystemService(Context.NOTIFICATION_SERVICE),
                arrayListOf(SCENE),
                arrayListOf("true"),
                arrayListOf(context.packageName),
                arrayListOf("true")
            )
        }.onFailure { Log.d(TAG, "OriginOS scene registration unavailable", it) }
    }

    private fun longValue(call: PluginCall, key: String, fallback: Long): Long =
        asLong(call.getData().opt(key), fallback)
}
