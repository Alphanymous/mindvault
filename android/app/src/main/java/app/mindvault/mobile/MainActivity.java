package app.mindvault.mobile;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge is created.
        registerPlugin(ShareReceiverPlugin.class);
        // Restored after Android stopped the app in the background: the launch intent is the share that was
        // already imported before. Swap it out so the share plugin doesn't import it a second time.
        if (savedInstanceState != null && getIntent() != null && !Intent.ACTION_MAIN.equals(getIntent().getAction())) {
            setIntent(new Intent(Intent.ACTION_MAIN).setPackage(getPackageName()));
        }
        super.onCreate(savedInstanceState);
    }
}
