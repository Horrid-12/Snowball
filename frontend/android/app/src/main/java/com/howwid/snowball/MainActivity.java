package com.howwid.snowball;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DynamicColorPlugin.class);
        registerPlugin(DocumentSaverPlugin.class);
        registerPlugin(IslandActivityPlugin.class);
        super.onCreate(savedInstanceState);
        if (getIntent() != null && getIntent().getBooleanExtra("snowball_island_open", false)) {
            IslandActivityPlugin.onOpenIntent(getIntent().getStringExtra("snowball_target"));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && intent.getBooleanExtra("snowball_island_open", false)) {
            IslandActivityPlugin.onOpenIntent(intent.getStringExtra("snowball_target"));
        }
    }
}
