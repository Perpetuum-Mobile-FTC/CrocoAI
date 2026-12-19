package tech.perpetuummobile.crocoai;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import tech.perpetuummobile.crocoai.push.CrocoPushPlugin;
import tech.perpetuummobile.crocoai.recorder.CrocoRecorderPlugin;

public class MainActivity extends BridgeActivity {

    static final String ORIGIN_HOST = "crocoai.perpetuummobile.tech";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CrocoPushPlugin.class); // local plugin: Android push over ntfy (push/)
        registerPlugin(CrocoRecorderPlugin.class); // local plugin: meeting recorder in segments (recorder/)
        super.onCreate(savedInstanceState);
        // Camera/microphone for getUserMedia (/scaneaza): only the CrocoAI origin, never another page or frame.
        bridge.getWebView().setWebChromeClient(new OriginChromeClient(bridge));
        // Cold start from the "scan" launcher shortcut: the shortcuts plugin only listens to onNewIntent.
        Intent intent = getIntent();
        if (savedInstanceState == null && intent != null && intent.hasExtra("shortcutId")) {
            bridge.onNewIntent(intent);
        }
    }

    static class OriginChromeClient extends BridgeWebChromeClient {

        OriginChromeClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            Uri origin = request.getOrigin();
            boolean ours = origin != null && "https".equals(origin.getScheme()) && ORIGIN_HOST.equals(origin.getHost())
                && origin.getPort() == -1;
            if (ours) {
                super.onPermissionRequest(request); // asks for the runtime permission, then grants
            } else {
                request.deny();
            }
        }
    }
}
