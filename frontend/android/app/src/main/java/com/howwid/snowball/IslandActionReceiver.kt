package com.howwid.snowball

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class IslandActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != IslandActivityPlugin.ACTION_BROADCAST) return
        IslandActivityPlugin.onNotificationAction(
            intent.getStringExtra("kind"),
            intent.getStringExtra("action")
        )
    }
}
