package ai.linedesk.app;

import android.content.Intent;
import android.net.Uri;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * A provider sign-in in the system browser (Chrome Custom Tabs), for the web app's native/sign-in/appSignIn.ts: Google refuses
 * sign-ins inside an app's web view. `start` opens the server's sign-in page and resolves with the address the page
 * ends on: the server's own https address at `callbackPath`, a verified app link (assetlinks.json), so it comes back
 * to this activity and to no other app. Closing the tab without finishing rejects with "cancelled".
 */
@CapacitorPlugin(name = "LinedeskAuth")
public class LinedeskAuthPlugin extends Plugin {

    private String pendingCallId = null;
    private String pendingHost = null;
    private String pendingPath = null;

    @PluginMethod
    public void start(PluginCall call) {
        String url = call.getString("url");
        String callbackPath = call.getString("callbackPath");
        Uri page = url == null ? null : Uri.parse(url);
        Uri server = Uri.parse(getBridge().getServerUrl());
        // Only the app's own server: nothing else is opened as a sign-in page.
        if (
            page == null ||
            callbackPath == null ||
            !callbackPath.startsWith("/") ||
            page.getHost() == null ||
            !page.getHost().equals(server.getHost()) ||
            !String.valueOf(page.getScheme()).equals(server.getScheme())
        ) {
            call.reject("bad_request");
            return;
        }
        cancelPending();
        call.setKeepAlive(true);
        getBridge().saveCall(call);
        pendingCallId = call.getCallbackId();
        pendingHost = server.getHost();
        pendingPath = callbackPath;
        new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(getActivity(), page);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (
            data == null ||
            pendingHost == null ||
            !"https".equals(data.getScheme()) ||
            !pendingHost.equals(data.getHost()) ||
            !pendingPath.equals(data.getPath())
        ) return;
        PluginCall call = takePending();
        if (call == null) return;
        JSObject answer = new JSObject();
        answer.put("url", data.toString());
        call.resolve(answer);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingCallId == null) return;
        // Back in the app: the hand-back intent arrives first when there is one; without it the tab was closed.
        getBridge().getWebView().postDelayed(this::cancelPending, 1000);
    }

    private PluginCall takePending() {
        if (pendingCallId == null) return null;
        PluginCall call = getBridge().getSavedCall(pendingCallId);
        pendingCallId = null;
        pendingHost = null;
        pendingPath = null;
        if (call != null) getBridge().releaseCall(call);
        return call;
    }

    private void cancelPending() {
        PluginCall call = takePending();
        if (call != null) call.reject("cancelled");
    }
}
