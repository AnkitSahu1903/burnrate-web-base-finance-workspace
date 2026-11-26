package in.burnrate.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        registerPlugin(BurnRateSessionPlugin.class);
        registerPlugin(BurnRateFilesPlugin.class);
        super.onCreate(state);
    }
}
