package com.howwid.snowball

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class IslandActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            IslandActivityPlugin.ACTION_BROADCAST -> IslandActivityPlugin.onNotificationAction(
                context,
                intent.getStringExtra(IslandNotifier.EXTRA_KEY),
                intent.getStringExtra(IslandNotifier.EXTRA_KIND),
                intent.getStringExtra(IslandNotifier.EXTRA_SESSION_ID),
                intent.getStringExtra(IslandNotifier.EXTRA_ACTION)
            )

            IslandActivityPlugin.ACTION_DISMISSED ->
                IslandActivityPlugin.onNotificationDismissed(intent.getStringExtra(IslandNotifier.EXTRA_KEY))
        }
    }
}
