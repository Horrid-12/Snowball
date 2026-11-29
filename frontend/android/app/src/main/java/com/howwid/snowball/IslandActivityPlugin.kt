package com.howwid.snowball

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.content.pm.PackageManager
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
        private const val CHANNEL_ID = "snowball_live_activity"
        private const val ID_DEEP_WORK = 2401
        private const val ID_POMODORO_FOCUS = 2402
        private const val ID_POMODORO_BREAK = 2403
        private const val ID_ACTIVE_TASK = 2404
        private const val EVENT_OPENED = "islandOpened"
        private const val EXTRA_OPEN = "snowball_island_open"
        private const val EXTRA_SCREEN = "snowball_target"
        const val ACTION_BROADCAST = "com.howwid.snowball.ISLAND_ACTION"
        private const val EVENT_ACTION = "islandAction"
        private const val EXTRA_KIND = "kind"
        private const val EXTRA_ACTION = "action"

        private const val OP_CREATE = 0
        private const val OP_UPDATE = 1
        private const val OP_END = 2

        private const val SCENE = "TRAIN"
        private const val TEMPLATE_BASE = 1
        private const val TEMPLATE_PROGRESS = 2
        private const val TEMPLATE_TEXT_ICON = 4

        @Volatile
        private var instance: IslandActivityPlugin? = null
        private var pendingOpen = false
        private var pendingScreen = "timer"
        private var pendingAction: Pair<String, String>? = null

        private fun idFor(kind: String?): Int = when (kind) {
            "pomodoroFocus" -> ID_POMODORO_FOCUS
            "pomodoroBreak" -> ID_POMODORO_BREAK
            "activeTask" -> ID_ACTIVE_TASK
            else -> ID_DEEP_WORK
        }

        /** Called by MainActivity for both the launch intent and onNewIntent. */
        @JvmStatic
        fun onOpenIntent(screen: String?) {
            pendingScreen = screen?.takeIf { it.isNotBlank() } ?: "timer"
            val plugin = instance
            if (plugin == null) pendingOpen = true else plugin.notifyOpened()
        }

        /** Broadcast entry point for notification actions. */
        @JvmStatic
        fun onNotificationAction(kind: String?, action: String?) {
            if (kind == null || action == null) return
            val plugin = instance
            if (plugin == null) pendingAction = kind to action else plugin.notifyAction(kind, action)
        }
    }

    private var pendingOperation = OP_CREATE

    override fun load() {
        super.load()
        instance = this
        if (pendingOpen) {
            pendingOpen = false
            notifyOpened()
        }
        pendingAction?.let {
            pendingAction = null
            notifyAction(it.first, it.second)
        }
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    private fun notifyOpened() {
        val data = JSObject()
        data.put("screen", pendingScreen)
        notifyListeners(EVENT_OPENED, data, true)
    }

    private fun notifyAction(kind: String, action: String) {
        val data = JSObject()
        data.put("kind", kind)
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
        val notificationId = idFor(call.getString("kind"))
        // Graceful OriginOS unmount: one final write with operation=2, then cancel.
        try {
            manager.notify(notificationId, buildNotification(OP_END, "", "", null, Icon.createWithResource(context, R.mipmap.ic_launcher)).build())
        } catch (e: Exception) {
            Log.w(TAG, "End hint failed", e)
        }
        try {
            manager.cancel(notificationId)
        } catch (e: Exception) {
            Log.w(TAG, "Cancel failed", e)
        }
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
        if (!notificationGranted()) {
            call.resolve(JSObject().apply { put("granted", false) })
            return
        }
        post(call, pendingOperation)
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

        val kind = call.getString("kind")
        val notificationId = idFor(kind)
        val subject = call.getString("title")?.takeIf { it.isNotBlank() }
            ?: call.getString("subject")?.takeIf { it.isNotBlank() }
            ?: "Deep Work"
        val remaining = longValue(call, "remainingMs", -1L)
        val baseContent = call.getString("content")?.takeIf { it.isNotBlank() }
            ?: if (remaining >= 0) formatElapsed(remaining) else formatElapsed(longValue(call, "elapsedMs", 0L))
        val state = call.getString("state") ?: "running"
        val content = if (state == "paused") "Paused · $baseContent" else baseContent
        val screen = call.getString("screen") ?: "timer"
        val progress = longValue(call, "progress", -1L).let { if (it in 0..100) it.toInt() else null }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (manager == null) {
            call.reject("Notification manager unavailable")
            return
        }

        createChannel(manager)
        if (operation == OP_CREATE) registerScene()

        val result = JSObject()
        try {
            val icon = Icon.createWithResource(context, R.mipmap.ic_launcher)
            manager.notify(notificationId, buildNotification(operation, subject, content, progress, icon, screen, kind ?: "deepWork", state == "paused").build())
            result.put("posted", true)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to post notification", e)
            result.put("posted", false)
        }
        result.put("operation", operation)
        result.put("originExtrasApplied", true)
        call.resolve(result)
    }

    private fun createChannel(manager: NotificationManager) {
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(CHANNEL_ID, "Live Activity", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Ongoing Deep Work Timer session"
            setSound(null, null)
            enableVibration(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(
        operation: Int,
        subject: String,
        content: String,
        progress: Int?,
        icon: Icon,
        screen: String = "timer",
        kind: String = "deepWork",
        paused: Boolean = false
    ): NotificationCompat.Builder {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_OPEN, true)
            putExtra(EXTRA_SCREEN, screen)
        }
        val open = PendingIntent.getActivity(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(subject)
            .setContentText(content)
            .setContentIntent(open)
            .setOngoing(operation != OP_END)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        if (progress != null && operation != OP_END) builder.setProgress(100, progress, false)
        if (operation != OP_END) {
            val toggleAction = if (paused) "resume" to "Resume" else "pause" to "Pause"
            val toggleIcon = if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
            builder.addAction(
                NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(context, toggleIcon),
                    toggleAction.second,
                    actionIntent(kind, toggleAction.first, 2)
                ).build()
            )
            builder.addAction(
                NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(context, android.R.drawable.ic_delete),
                    "Stop",
                    actionIntent(kind, "stop", 3)
                ).build()
            )
        }
        builder.addExtras(originExtras(operation, subject, content, progress, icon, open))
        return builder
    }

    private fun actionIntent(kind: String, action: String, requestCode: Int): PendingIntent {
        val intent = Intent(ACTION_BROADCAST)
            .setPackage(context.packageName)
            .putExtra(EXTRA_KIND, kind)
            .putExtra(EXTRA_ACTION, action)
        return PendingIntent.getBroadcast(
            context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    /** Wire keys recovered from OriginOS 6; ignored silently by other ROMs. */
    private fun originExtras(
        operation: Int,
        subject: String,
        content: String,
        progress: Int?,
        icon: Icon,
        open: PendingIntent
    ): Bundle {
        val extras = Bundle()
        extras.putInt("notification.superx.operation", operation)
        extras.putBoolean("notification.superx.showNotify", true)
        extras.putInt("notification.superx.template", if (progress != null) TEMPLATE_PROGRESS else TEMPLATE_BASE)
        extras.putString("notification.superx.scene", SCENE)
        extras.putInt("notification.superx.changedRecord", 0)
        extras.putParcelable("notification.superx.clickResp", open)

        val baseInfos = Bundle()
        baseInfos.putCharSequence("notification.superx.baseInfos.title", subject)
        baseInfos.putCharSequence("notification.superx.baseInfos.content", content)
        baseInfos.putParcelable("notification.superx.baseInfos.icon", icon)
        extras.putBundle("notification.superx.baseInfos", baseInfos)

        val capsule = Bundle()
        capsule.putInt("notification.superx.capsule.state", 1)
        capsule.putCharSequence("notification.superx.capsule.content", "$subject · $content")
        capsule.putParcelable("notification.superx.capsule.icon", icon)
        extras.putBundle("notification.superx.capsule", capsule)

        val infos = Bundle()
        if (progress != null) {
            infos.putInt("notification.superx.infos.progress", progress)
            infos.putParcelableArrayList("notification.superx.infos.nodeIcon", arrayListOf(icon, icon))
            infos.putParcelable("notification.superx.infos.indicatorIcon", icon)
            infos.putInt("notification.superx.infos.indicatorLoc", 1)
        } else {
            infos.putString("notification.superx.infos.describe", subject)
            infos.putString("notification.superx.infos.coreInfo", content)
            infos.putParcelable("notification.superx.infos.image", icon)
        }
        extras.putBundle("notification.superx.infos", infos)

        val shortInfos = Bundle()
        shortInfos.putString("notification.superx.shortInfos.describeShort", subject)
        shortInfos.putString("notification.superx.shortInfos.coreInfoShort", content)
        shortInfos.putParcelable("notification.superx.shortInfos.image", icon)
        extras.putBundle("notification.superx.shortInfos", shortInfos)

        val island = Bundle()
        island.putInt("island.superx.leftTemplate", 1)
        island.putInt("island.superx.rightTemplate", if (progress != null) TEMPLATE_PROGRESS else TEMPLATE_TEXT_ICON)
        val left = Bundle()
        left.putString("island.superx.leftInfo.content", subject)
        left.putParcelable("island.superx.leftInfo.icon", icon)
        island.putBundle("island.superx.leftInfo", left)
        val right = Bundle()
        if (progress != null) {
            right.putInt("island.superx.rightInfo.progressValue", progress)
            right.putInt("island.superx.rightInfo.progressState", 0)
        } else {
            right.putString("island.superx.rightInfo.content", content)
            right.putParcelable("island.superx.rightInfo.icon", icon)
        }
        island.putBundle("island.superx.rightInfo", right)
        extras.putBundle("notification.superx.island", island)
        return extras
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

    // Capacitor JSON numbers arrive as Integer/Long/Double; getLong() only accepts Long.
    private fun longValue(call: PluginCall, key: String, fallback: Long): Long =
        call.getDouble(key, fallback.toDouble())?.toLong() ?: fallback

    private fun formatElapsed(ms: Long): String {
        if (ms <= 0) return "Session started"
        val total = ms / 1000
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = total % 60
        return if (hours > 0) "%dh %02dm".format(hours, minutes) else "%dm %02ds".format(minutes, seconds)
    }
}
