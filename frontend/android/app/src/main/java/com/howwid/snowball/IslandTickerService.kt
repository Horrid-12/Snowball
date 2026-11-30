package com.howwid.snowball

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps all active Deep Work sessions ticking every second even while the app is
 * backgrounded or the screen is locked. Reuses each session's notification ID so
 * no duplicate notifications ever appear.
 */
class IslandTickerService : Service() {

    companion object {
        const val ACTION_START = "com.howwid.snowball.ISLAND_TICKER_START"
        const val ACTION_REFRESH = "com.howwid.snowball.ISLAND_TICKER_REFRESH"
        const val EXTRA_KEY = "key"
        const val EXTRA_OPERATION = "operation"

        fun start(context: Context, key: String, operation: Int) {
            val intent = Intent(context, IslandTickerService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_KEY, key)
                putExtra(EXTRA_OPERATION, operation)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun refresh(context: Context) {
            val intent = Intent(context, IslandTickerService::class.java).apply {
                action = ACTION_REFRESH
            }
            context.startService(intent)
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var tickRunnable: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val preferredKey = intent?.getStringExtra(EXTRA_KEY)
        val preferred = preferredKey?.let { IslandSessionStore.sessions[it] }?.takeUnless { it.paused }
        val anchor = preferred ?: IslandSessionStore.anyRunning()

        if (anchor == null) {
            stopTicking()
            IslandSessionStore.serviceRunning = false
            val removeFlag = if (IslandSessionStore.sessions.isEmpty()) {
                ServiceCompat.STOP_FOREGROUND_REMOVE
            } else {
                ServiceCompat.STOP_FOREGROUND_DETACH
            }
            ServiceCompat.stopForeground(this, removeFlag)
            stopSelf()
            return START_NOT_STICKY
        }

        IslandSessionStore.serviceRunning = true
        val operation = intent?.getIntExtra(EXTRA_OPERATION, IslandActivityPlugin.OP_UPDATE)
            ?: IslandActivityPlugin.OP_UPDATE
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (manager != null) {
            IslandNotifier.createChannel(manager)
        }
        val fgId = IslandSessionStore.idFor(anchor.key, anchor.kind)
        val notification = IslandNotifier.buildForSession(this, anchor, operation, fgId)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(fgId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(fgId, notification)
        }
        scheduleNextTick()
        return START_STICKY
    }

    private fun scheduleNextTick() {
        stopTicking()
        val runnable = object : Runnable {
            override fun run() {
                val now = System.currentTimeMillis()
                val running = IslandSessionStore.sessions.values.filter { !it.paused }
                if (running.isEmpty()) {
                    stopTicking()
                    IslandSessionStore.serviceRunning = false
                    val removeFlag = if (IslandSessionStore.sessions.isEmpty()) {
                        ServiceCompat.STOP_FOREGROUND_REMOVE
                    } else {
                        ServiceCompat.STOP_FOREGROUND_DETACH
                    }
                    ServiceCompat.stopForeground(this@IslandTickerService, removeFlag)
                    stopSelf()
                    return
                }
                var minDelay = 1000L
                var anyPendingTick = false
                for (session in running) {
                    val finished = session.targetMs > 0 && session.remainingAt(now) <= 0L
                    val nextSec = session.displaySeconds(now)
                    if (nextSec != session.lastPublishedSecond) {
                        session.revision += 1
                        IslandNotifier.publish(this@IslandTickerService, session, IslandActivityPlugin.OP_UPDATE)
                    }
                    if (!finished) {
                        anyPendingTick = true
                        val delay = session.nextTickDelayMs(now)
                        if (delay < minDelay) minDelay = delay
                    }
                }
                if (anyPendingTick) {
                    handler.postDelayed(this, minDelay.coerceIn(80L, 1000L))
                } else {
                    stopTicking()
                }
            }
        }
        tickRunnable = runnable
        val now = System.currentTimeMillis()
        val activeTimedOrOpen = IslandSessionStore.sessions.values.filter {
            !it.paused && (it.targetMs <= 0 || it.remainingAt(now) > 0L)
        }
        if (activeTimedOrOpen.isEmpty()) return
        val delay = activeTimedOrOpen.minOf { it.nextTickDelayMs(now) }.coerceIn(80L, 1000L)
        handler.postDelayed(runnable, delay)
    }

    private fun stopTicking() {
        tickRunnable?.let(handler::removeCallbacks)
        tickRunnable = null
    }

    override fun onDestroy() {
        stopTicking()
        IslandSessionStore.serviceRunning = false
        super.onDestroy()
    }
}
