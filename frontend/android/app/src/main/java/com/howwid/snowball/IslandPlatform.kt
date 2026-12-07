package com.howwid.snowball

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.util.Log
import androidx.core.app.NotificationCompat

/** Which OEM surface the ongoing notification is presented on. */
internal enum class IslandPlatform(val id: String) {
    VIVO_ORIGIN("vivo"),
    SAMSUNG_NOW_BAR("samsung"),
    ONEPLUS_LIVE_ALERTS("oneplus"),
    ANDROID_LIVE_UPDATES("android"),
    STANDARD("standard")
}

internal data class IslandCapabilities(
    val platform: IslandPlatform,
    /** vivo OriginOS "superx" island extras are understood by the system UI. */
    val originOSExtras: Boolean,
    /** The system can promote this notification as an Android 16 Live Update. */
    val liveUpdates: Boolean
)

/**
 * Everything the notifier needs to render one platform-agnostic session.
 * Adapters receive this instead of OEM-specific arguments.
 */
internal data class IslandNotificationSpec(
    val notificationId: Int,
    val key: String,
    val kind: String,
    val sessionId: String,
    val operation: Int,
    val subject: String,
    val status: String,
    val clock: String,
    val progress: Int?,
    val paused: Boolean,
    val revision: Int,
    val screen: String = "timer",
    val timed: Boolean = false,
    val anchorMs: Long = 0L,
    val promotionSuppressed: Boolean = false
)

internal object IslandNotificationActions {
    fun intent(
        context: Context,
        spec: IslandNotificationSpec,
        action: String,
        requestCode: Int
    ): PendingIntent {
        // Explicit receiver class is required on Android 8+ (and when the manifest receiver
        // has no intent-filter); otherwise PendingIntent.getBroadcast silently drops it.
        val intent = Intent(context, IslandActionReceiver::class.java).apply {
            this.action = IslandActivityPlugin.ACTION_BROADCAST
            putExtra(IslandNotifier.EXTRA_KEY, spec.key)
            putExtra(IslandNotifier.EXTRA_KIND, spec.kind)
            putExtra(IslandNotifier.EXTRA_SESSION_ID, spec.sessionId)
            putExtra(IslandNotifier.EXTRA_ACTION, action)
        }
        return PendingIntent.getBroadcast(
            context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    /** Fires when the user dismisses/demotes a promoted Live Update. */
    fun dismissIntent(context: Context, spec: IslandNotificationSpec): PendingIntent {
        val intent = Intent(context, IslandActionReceiver::class.java).apply {
            action = IslandActivityPlugin.ACTION_DISMISSED
            putExtra(IslandNotifier.EXTRA_KEY, spec.key)
            putExtra(IslandNotifier.EXTRA_KIND, spec.kind)
        }
        return PendingIntent.getBroadcast(
            context,
            spec.notificationId * 10 + 3,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }
}

/**
 * A platform integration only decides how an already-built notification is
 * surfaced. Session state, timers, actions and lifecycle stay shared.
 */
internal interface IslandPlatformAdapter {
    val platform: IslandPlatform

    /** @return true when an OEM/system surface consumed the notification. */
    fun decorate(
        builder: NotificationCompat.Builder,
        spec: IslandNotificationSpec,
        context: Context,
        open: PendingIntent
    ): Boolean
}

/** vivo OriginOS 5/6 Atomic Island: opaque "superx" extras, ignored by every other ROM. */
internal object VivoOriginAdapter : IslandPlatformAdapter {
    override val platform = IslandPlatform.VIVO_ORIGIN

    override fun decorate(
        builder: NotificationCompat.Builder,
        spec: IslandNotificationSpec,
        context: Context,
        open: PendingIntent
    ): Boolean {
        val icon = Icon.createWithResource(context, R.mipmap.ic_launcher_foreground)
        builder.addExtras(IslandOriginOSExtras.build(context, spec, icon, open))
        return true
    }
}

/**
 * Android 16 Live Updates, consumed by Samsung Now Bar (One UI 8) and OnePlus
 * Live Alerts (OxygenOS 16) as well as stock Android. The only documented hooks
 * are the promotion request, the status-chip text and the ongoing flag.
 */
internal open class PromotedLiveUpdateAdapter(
    override val platform: IslandPlatform
) : IslandPlatformAdapter {

    override fun decorate(
        builder: NotificationCompat.Builder,
        spec: IslandNotificationSpec,
        context: Context,
        open: PendingIntent
    ): Boolean {
        if (spec.operation == IslandActivityPlugin.OP_END) return false
        if (spec.promotionSuppressed) return false
        builder.setColor(accentColor(spec))
        builder.setStyle(progressStyle(spec))
        builder.setRequestPromotedOngoing(true)
        chipText(spec)?.let(builder::setShortCriticalText)
        builder.setDeleteIntent(IslandNotificationActions.dismissIntent(context, spec))
        return true
    }

    companion object {
        // Match the vivo Origin Island accents. Promoted notifications must not
        // be colorized, so the card surface itself stays system-themed; brand
        // color is carried by the notification accent and the progress segment.
        const val ACCENT_RUNNING = 0xFFE5FF64.toInt()
        const val ACCENT_PAUSED = 0xFFFF795C.toInt()

        fun accentColor(spec: IslandNotificationSpec): Int =
            if (spec.paused) ACCENT_PAUSED else ACCENT_RUNNING

        fun progressStyle(spec: IslandNotificationSpec): NotificationCompat.ProgressStyle {
            val style = NotificationCompat.ProgressStyle()
                .setProgressSegments(
                    listOf(
                        NotificationCompat.ProgressStyle.Segment(100).setColor(accentColor(spec))
                    )
                )
            val progress = spec.progress
            if (progress == null) {
                // Open-ended sessions have no completion fraction; a single
                // colored segment styles the indeterminate bar.
                style.setProgressIndeterminate(true)
            } else {
                style.setProgress(progress.coerceIn(0, 100))
            }
            return style
        }

        /**
         * Chip text is static, so it is only used for paused clocks; a running
         * clock must stay a chronometer or the chip would freeze at one value.
         * The chip is at most 96dp wide, so long values are left to the system.
         */
        fun chipText(spec: IslandNotificationSpec): String? =
            if (spec.paused && spec.clock.isNotEmpty() && spec.clock.length <= 7) spec.clock else null
    }
}

internal object SamsungNowBarAdapter : PromotedLiveUpdateAdapter(IslandPlatform.SAMSUNG_NOW_BAR)

internal object OnePlusLiveAlertsAdapter : PromotedLiveUpdateAdapter(IslandPlatform.ONEPLUS_LIVE_ALERTS)

internal object AndroidLiveUpdatesAdapter : PromotedLiveUpdateAdapter(IslandPlatform.ANDROID_LIVE_UPDATES)

/** Plain ongoing notification: the fallback on every unsupported device/OS. */
internal object StandardNotificationAdapter : IslandPlatformAdapter {
    override val platform = IslandPlatform.STANDARD

    override fun decorate(
        builder: NotificationCompat.Builder,
        spec: IslandNotificationSpec,
        context: Context,
        open: PendingIntent
    ): Boolean = false
}

internal object IslandPlatforms {
    private const val TAG = "IslandPlatforms"
    private const val LIVE_UPDATES_MIN_SDK = 36

    /**
     * Pure capability detection so it can be unit tested: the OS must be able to
     * promote ongoing notifications (Android 16) and the user must not have
     * disabled Live Updates for the app.
     */
    fun detect(sdkInt: Int, manufacturer: String, canPromote: Boolean): IslandCapabilities {
        val originOS = manufacturer.equals("vivo", true) || manufacturer.equals("iqoo", true)
        val liveUpdates = !originOS && sdkInt >= LIVE_UPDATES_MIN_SDK && canPromote
        val platform = when {
            originOS -> IslandPlatform.VIVO_ORIGIN
            !liveUpdates -> IslandPlatform.STANDARD
            manufacturer.equals("samsung", true) -> IslandPlatform.SAMSUNG_NOW_BAR
            manufacturer.equals("oneplus", true) -> IslandPlatform.ONEPLUS_LIVE_ALERTS
            else -> IslandPlatform.ANDROID_LIVE_UPDATES
        }
        return IslandCapabilities(platform, originOS, liveUpdates)
    }

    fun capabilities(context: Context): IslandCapabilities {
        val canPromote = if (Build.VERSION.SDK_INT >= LIVE_UPDATES_MIN_SDK) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            runCatching { manager?.canPostPromotedNotifications() == true }.getOrDefault(false)
        } else {
            false
        }
        return detect(Build.VERSION.SDK_INT, Build.MANUFACTURER ?: "", canPromote)
    }

    fun adapterFor(platform: IslandPlatform): IslandPlatformAdapter = when (platform) {
        IslandPlatform.VIVO_ORIGIN -> VivoOriginAdapter
        IslandPlatform.SAMSUNG_NOW_BAR -> SamsungNowBarAdapter
        IslandPlatform.ONEPLUS_LIVE_ALERTS -> OnePlusLiveAlertsAdapter
        IslandPlatform.ANDROID_LIVE_UPDATES -> AndroidLiveUpdatesAdapter
        IslandPlatform.STANDARD -> StandardNotificationAdapter
    }
}

/**
 * vivo OriginOS 5/6 Atomic Island extras. Wire keys from the OriginOS spec;
 * unrecognised keys are ignored silently by other ROMs.
 */
internal object IslandOriginOSExtras {
    private const val SCENE = "TRAIN"
    // Official OriginOS 5/6 Atomic Island template ids:
    // 4 = Base (single card, no redundant secondary infos block)
    // 6 = Capsule text right-island (clock without duplicate right icon)
    private const val TEMPLATE_BASE = 4
    private const val TEMPLATE_CAPSULE = 6
    private const val SUB_INFO_ACTION_ICONS = 4
    private const val ACCENT_LIME = 0xFFE5FF64.toInt()
    private const val ACCENT_CORAL = 0xFFFF795C.toInt()
    private const val CAPSULE_BG = 0xFF221D35.toInt()
    private const val CAPSULE_BG_PAUSED = 0xFF2D1A18.toInt()

    fun build(
        context: Context,
        spec: IslandNotificationSpec,
        icon: Icon,
        open: PendingIntent
    ): Bundle {
        val accent = if (spec.paused) ACCENT_CORAL else ACCENT_LIME
        val capsuleBg = if (spec.paused) CAPSULE_BG_PAUSED else CAPSULE_BG
        val coloredClock = coloredText(spec.clock, accent)

        val extras = Bundle()
        extras.putInt("notification.superx.operation", spec.operation)
        extras.putBoolean("notification.superx.showNotify", spec.operation != IslandActivityPlugin.OP_END)
        extras.putInt("notification.superx.template", TEMPLATE_BASE)
        extras.putString("notification.superx.scene", SCENE)
        extras.putInt("notification.superx.changedRecord", spec.revision)
        extras.putParcelable("notification.superx.clickResp", open)

        // Base template (4): single card with icon, live clock in title, status in
        // content, and clickable Pause/Resume + Stop action icons on the right.
        val baseInfos = Bundle()
        val cardTitle = if (spec.clock.isNotEmpty()) "${spec.subject} · ${spec.clock}" else spec.subject
        val cardStatus = if (spec.progress != null) "${spec.status} · ${spec.progress}%" else spec.status
        baseInfos.putCharSequence("notification.superx.baseInfos.title", cardTitle)
        baseInfos.putCharSequence("notification.superx.baseInfos.content", cardStatus)
        baseInfos.putParcelable("notification.superx.baseInfos.icon", icon)
        if (spec.operation != IslandActivityPlugin.OP_END) {
            val toggleAction = if (spec.paused) "resume" else "pause"
            val toggleIcon = if (spec.paused) R.drawable.island_action_play else R.drawable.island_action_pause
            val baseReq = spec.notificationId * 10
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
                    IslandNotificationActions.intent(context, spec, toggleAction, baseReq + 1),
                    IslandNotificationActions.intent(context, spec, "stop", baseReq + 2)
                )
            )
        } else {
            baseInfos.putInt("notification.superx.baseInfos.subInfo", 0)
        }
        extras.putBundle("notification.superx.baseInfos", baseInfos)

        val capsule = Bundle()
        capsule.putInt("notification.superx.capsule.state", 1)
        capsule.putCharSequence("notification.superx.capsule.content", "${spec.subject} · ${spec.clock}")
        extras.putBundle("notification.superx.capsule", capsule)

        extras.putBundle("notification.superx.infos", Bundle())

        val shortInfos = Bundle()
        shortInfos.putString("notification.superx.shortInfos.describeShort", spec.subject)
        shortInfos.putString("notification.superx.shortInfos.coreInfoShort", spec.clock)
        shortInfos.putParcelable("notification.superx.shortInfos.image", icon)
        extras.putBundle("notification.superx.shortInfos", shortInfos)

        // Collapsed island: left = icon + subject, right = clock capsule (no duplicate icon).
        val island = Bundle()
        island.putInt("island.superx.leftTemplate", 1)
        island.putInt("island.superx.rightTemplate", TEMPLATE_CAPSULE)
        val left = Bundle()
        left.putString("island.superx.leftInfo.content", spec.subject)
        left.putParcelable("island.superx.leftInfo.icon", icon)
        island.putBundle("island.superx.leftInfo", left)
        val right = Bundle()
        right.putCharSequence("island.superx.rightInfo.capsuleContent", coloredClock)
        right.putInt("island.superx.rightInfo.capsuleBgColor", capsuleBg)
        island.putBundle("island.superx.rightInfo", right)
        extras.putBundle("notification.superx.island", island)
        return extras
    }

    /** Best-effort non-SDK hook; absence is normal and never affects fallback. */
    fun registerScene(context: Context) {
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
        }.onFailure { Log.d("IslandOriginOS", "OriginOS scene registration unavailable", it) }
    }

    private fun coloredText(text: String, color: Int): SpannableString = SpannableString(text).apply {
        setSpan(ForegroundColorSpan(color), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}
