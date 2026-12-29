package io.github.m4roon3d.papertrail;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PapertrailFilesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
