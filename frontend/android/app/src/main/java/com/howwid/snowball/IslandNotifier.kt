package com.howwid.snowball

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import kotlin.math.max

/**
 * Renders the shared session model into one ongoing notification and hands it
 * to the platform adapter for the current device (OriginOS extras, Live Update
 * promotion, or plain fallback).
 */
internal object IslandNotifier {
    private const val TAG = "IslandNotifier"
    const val CHANNEL_ID = "snowball_live_activity"
    private const val EXTRA_OPEN = "snowball_island_open"
    private const val EXTRA_SCREEN = "snowball_target"
    const val EXTRA_KEY = "key"
    const val EXTRA_KIND = "kind"
    const val EXTRA_SESSION_ID = "sessionId"
    const val EXTRA_ACTION = "action"
    private const val ACCENT_PURPLE = 0xFF8B5CF6.toInt()

    private val mainHandler = Handler(Looper.getMainLooper())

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
        synchronized(IslandSessionStore.lock) {
            if (session.cancelled) return false
            val current = IslandSessionStore.sessions[session.key]
            if (current !== session) return false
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
    }

    fun endAndCancel(context: Context, key: String, kind: String, revision: Int, notificationId: Int) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        runCatching { manager.notify(notificationId, buildEndNotification(context, key, kind, revision, notificationId)) }
            .onFailure { Log.w(TAG, "End hint failed", it) }
        runCatching { manager.cancel(notificationId) }
            .onFailure { Log.w(TAG, "Cancel failed", it) }
        // Safety sweep: if OriginOS SystemUI was mid-transition between OP_END and cancel,
        // ensure the notification is still cancelled 150 ms later (unless a new session claimed the ID).
        mainHandler.postDelayed({
            val stillInUse = synchronized(IslandSessionStore.lock) {
                notificationId in IslandSessionStore.activeIds()
            }
            if (!stillInUse) {
                runCatching { manager.cancel(notificationId) }
            }
        }, 150L)
    }

    fun sweepOrphanedNotifications(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val activeIds = synchronized(IslandSessionStore.lock) { IslandSessionStore.activeIds() }
        runCatching {
            manager.activeNotifications
                .filter { it.notification.channelId == CHANNEL_ID && it.id !in activeIds }
                .forEach { orphan ->
                    runCatching { manager.notify(orphan.id, buildEndNotification(context, "", "deepWork", Int.MAX_VALUE, orphan.id)) }
                    runCatching { manager.cancel(orphan.id) }
                }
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
        val spec = IslandNotificationSpec(
            notificationId = notificationId,
            key = session.key,
            kind = session.kind,
            sessionId = session.sessionId,
            operation = operation,
            subject = session.title,
            status = status,
            clock = clock,
            progress = progress,
            paused = session.paused,
            revision = session.revision,
            screen = session.screen,
            timed = timed,
            anchorMs = anchorMs,
            promotionSuppressed = session.liveUpdateDismissed
        )
        return buildNotification(context, spec, IslandPlatforms.capabilities(context)).build()
    }

    fun buildEndNotification(context: Context, key: String, kind: String, revision: Int, notificationId: Int): Notification {
        val spec = IslandNotificationSpec(
            notificationId = notificationId,
            key = key,
            kind = kind,
            sessionId = "",
            operation = IslandActivityPlugin.OP_END,
            subject = "",
            status = "",
            clock = "",
            progress = null,
            paused = false,
            revision = revision
        )
        return buildNotification(context, spec, IslandPlatforms.capabilities(context)).build()
    }

    /** Best-effort OriginOS scene registration; only meaningful on vivo devices. */
    fun registerScene(context: Context) {
        if (!IslandPlatforms.capabilities(context).originOSExtras) return
        IslandOriginOSExtras.registerScene(context)
    }

    private fun buildNotification(
        context: Context,
        spec: IslandNotificationSpec,
        capabilities: IslandCapabilities
    ): NotificationCompat.Builder {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_OPEN, true)
            putExtra(EXTRA_SCREEN, spec.screen)
        }
        val open = PendingIntent.getActivity(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val fallbackText = if (spec.clock.isNotEmpty()) "${spec.status} · ${spec.clock}" else spec.status
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher_foreground)
            .setContentTitle(spec.subject)
            .setContentText(fallbackText)
            .setContentIntent(open)
            .setOngoing(spec.operation != IslandActivityPlugin.OP_END)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setColor(ACCENT_PURPLE)
        if (!spec.paused && spec.operation != IslandActivityPlugin.OP_END && spec.anchorMs > 0L) {
            builder.setWhen(spec.anchorMs)
            builder.setUsesChronometer(true)
            builder.setChronometerCountDown(spec.timed)
        }
        if (spec.progress != null && spec.operation != IslandActivityPlugin.OP_END) {
            builder.setProgress(100, spec.progress, false)
        }
        if (spec.operation != IslandActivityPlugin.OP_END) {
            val toggleAction = if (spec.paused) "resume" to "Resume" else "pause" to "Pause"
            val toggleIcon = if (spec.paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
            val baseReq = spec.notificationId * 10
            builder.addAction(
                NotificationCompat.Action.Builder(
                    androidx.core.graphics.drawable.IconCompat.createWithResource(context, toggleIcon),
                    toggleAction.second,
                    IslandNotificationActions.intent(context, spec, toggleAction.first, baseReq + 1)
                ).build()
            )
            builder.addAction(
                NotificationCompat.Action.Builder(
                    androidx.core.graphics.drawable.IconCompat.createWithResource(context, android.R.drawable.ic_delete),
                    "Stop",
                    IslandNotificationActions.intent(context, spec, "stop", baseReq + 2)
                ).build()
            )
        }
        IslandPlatforms.adapterFor(capabilities.platform).decorate(builder, spec, context, open)
        return builder
    }

    internal fun formatSeconds(totalSeconds: Long): String {
        val total = max(0L, totalSeconds)
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = total % 60
        return if (hours > 0) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
    }
}
