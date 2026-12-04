package com.howwid.snowball

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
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

/**
 * Capacitor bridge for the shared Island session model. Platform rendering is
 * delegated to [IslandNotifier] / [IslandPlatforms]; this class only translates
 * JS calls, permission results and notification actions.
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
        const val ACTION_DISMISSED = "com.howwid.snowball.ISLAND_DISMISSED"
        private const val EVENT_ACTION = "islandAction"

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

        /** The user dismissed/demoted the promoted Live Update: stop re-promoting this session. */
        @JvmStatic
        fun onNotificationDismissed(key: String?) {
            val effectiveKey = key?.takeIf { it.isNotBlank() } ?: return
            synchronized(IslandSessionStore.lock) {
                IslandSessionStore.sessions[effectiveKey]?.liveUpdateDismissed = true
            }
        }

        private fun handleNativeAction(context: Context, key: String, kind: String, action: String) {
            val now = System.currentTimeMillis()
            when (action) {
                "pause" -> {
                    val session = synchronized(IslandSessionStore.lock) {
                        val s = IslandSessionStore.sessions[key] ?: return
                        if (s.paused || s.cancelled) return
                        s.pausedRemainingMs = s.remainingAt(now)
                        s.pausedElapsedMs = s.elapsedAt(now)
                        s.paused = true
                        s.revision += 1
                        s
                    }
                    instance?.cancelFallbackTicker(key)
                    IslandNotifier.publish(context, session, OP_UPDATE)
                    if (IslandSessionStore.serviceRunning) {
                        runCatching { IslandTickerService.refresh(context) }
                    }
                }
                "resume" -> {
                    val session = synchronized(IslandSessionStore.lock) {
                        val s = IslandSessionStore.sessions[key] ?: return
                        if (!s.paused || s.cancelled) return
                        s.expectedEndAt = now + s.pausedRemainingMs
                        s.startedAtWallMs = now - s.pausedElapsedMs
                        s.paused = false
                        s.revision += 1
                        s
                    }
                    val started = runCatching {
                        IslandTickerService.start(context, key, OP_UPDATE)
                        true
                    }.getOrDefault(false)
                    IslandNotifier.publish(context, session, OP_UPDATE)
                    if (!started) instance?.scheduleFallbackTicker(key)
                }
                "stop" -> {
                    val (previous, id) = synchronized(IslandSessionStore.lock) {
                        val prev = IslandSessionStore.sessions.remove(key)
                        prev?.cancelled = true
                        val nid = IslandSessionStore.idFor(key, kind)
                        IslandSessionStore.releaseId(key)
                        prev to nid
                    }
                    instance?.cancelFallbackTicker(key)
                    val revision = (previous?.revision ?: 0) + 1
                    if (IslandSessionStore.serviceRunning) {
                        runCatching { IslandTickerService.refresh(context) }
                    }
                    IslandNotifier.endAndCancel(context, key, kind, revision, id)
                    IslandNotifier.sweepOrphanedNotifications(context)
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
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
        if (manager == null) {
            call.reject("Notification manager unavailable")
            return
        }
        val kind = call.getString("kind") ?: "deepWork"
        val suppliedKey = call.getString("key")?.takeIf { it.isNotBlank() }

        // If no specific session key was passed (or bare kind like "deepWork"),
        // sweep every active session belonging to that kind.
        val targets = synchronized(IslandSessionStore.lock) {
            val keys = if (suppliedKey != null && suppliedKey != kind) {
                listOf(suppliedKey)
            } else {
                val matched = IslandSessionStore.sessions.values
                    .filter { it.kind == kind || it.key == kind }
                    .map { it.key }
                if (matched.isEmpty()) listOf(kind) else matched
            }
            keys.map { key ->
                val prev = IslandSessionStore.sessions.remove(key)
                prev?.cancelled = true
                val id = IslandSessionStore.idFor(key, kind)
                IslandSessionStore.releaseId(key)
                Triple(key, id, (prev?.revision ?: 0) + 1)
            }
        }

        targets.forEach { (key, _, _) -> cancelFallbackTicker(key) }
        if (IslandSessionStore.serviceRunning) {
            runCatching { IslandTickerService.refresh(context) }
        }
        targets.forEach { (key, notificationId, revision) ->
            IslandNotifier.endAndCancel(context, key, kind, revision, notificationId)
        }
        IslandNotifier.sweepOrphanedNotifications(context)
        call.resolve(JSObject().apply { put("ended", true) })
    }

    @PluginMethod
    fun checkPermission(call: PluginCall) {
        val result = JSObject()
        result.put("granted", notificationGranted())
        call.resolve(result)
    }

    /** Capability report for JS/settings: which surface will actually show the session. */
    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val capabilities = IslandPlatforms.capabilities(context)
        val result = JSObject()
        result.put("platform", capabilities.platform.id)
        result.put("originOSExtras", capabilities.originOSExtras)
        result.put("liveUpdates", capabilities.liveUpdates)
        result.put("notificationsGranted", notificationGranted())
        result.put("sdkInt", Build.VERSION.SDK_INT)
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
        val session = synchronized(IslandSessionStore.lock) {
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

            LiveSession(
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
            ).also {
                IslandSessionStore.sessions[key] = it
            }
        }
        if (operation == OP_CREATE) IslandNotifier.registerScene(context)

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
        result.put("originExtrasApplied", IslandPlatforms.capabilities(context).originOSExtras)
        call.resolve(result)
    }

    private fun scheduleFallbackTicker(key: String) {
        cancelFallbackTicker(key)
        val ticker = object : Runnable {
            override fun run() {
                val now = System.currentTimeMillis()
                val delay = synchronized(IslandSessionStore.lock) {
                    val session = IslandSessionStore.sessions[key]
                    if (session == null || session.paused || session.cancelled) return
                    session.revision += 1
                    IslandNotifier.publish(context, session, OP_UPDATE)
                    if (session.targetMs > 0 && session.remainingAt(now) <= 0L) return
                    session.nextTickDelayMs(now)
                }
                handler.postDelayed(this, delay)
            }
        }
        fallbackTickers[key] = ticker
        val delay = synchronized(IslandSessionStore.lock) {
            val session = IslandSessionStore.sessions[key] ?: return
            session.nextTickDelayMs(System.currentTimeMillis())
        }
        handler.postDelayed(ticker, delay)
    }

    private fun cancelFallbackTicker(key: String) {
        fallbackTickers.remove(key)?.let(handler::removeCallbacks)
    }

    private fun longValue(call: PluginCall, key: String, fallback: Long): Long =
        asLong(call.getData().opt(key), fallback)
}
