import AuthenticationServices
import Capacitor
import UIKit

/// The app's web view (Capacitor's bridge) with our own plugins registered; the npm plugins register themselves.
class LinedeskViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(LinedeskAuthPlugin())
    }
}

/// A provider sign-in in the system's sign-in browser (ASWebAuthenticationSession), for the web app's
/// native/sign-in/appSignIn.ts: Google refuses sign-ins inside an app's web view, and this sheet is the one Apple expects.
/// `start` opens the server's sign-in page and resolves with the address it ends on: the server's own https address at
/// `callbackPath` (`.https` callback, iOS 17.4: only an app with the server's associated domain gets it, no custom
/// scheme another app could also claim). Closing the sheet rejects with "cancelled".
@objc(LinedeskAuthPlugin)
public class LinedeskAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "LinedeskAuthPlugin"
    public let jsName = "LinedeskAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise)
    ]
    private var session: ASWebAuthenticationSession?

    @objc func start(_ call: CAPPluginCall) {
        guard
            let address = call.getString("url"), let url = URL(string: address),
            let callbackPath = call.getString("callbackPath"), callbackPath.hasPrefix("/"),
            // Only the app's own server: nothing else is opened as a sign-in page.
            let server = bridge?.config.serverURL, let host = server.host, url.host == host, url.scheme == "https",
            server.scheme == "https"
        else {
            call.reject("bad_request")
            return
        }
        DispatchQueue.main.async {
            self.session?.cancel()
            let callback = ASWebAuthenticationSession.Callback.https(host: host, path: callbackPath)
            let session = ASWebAuthenticationSession(url: url, callback: callback) { callbackURL, _ in
                self.session = nil
                if let callbackURL {
                    call.resolve(["url": callbackURL.absoluteString])
                } else {
                    call.reject("cancelled")
                }
            }
            session.presentationContextProvider = self
            // Shares Safari's cookies: someone signed in to Google or Apple in Safari does not type it again. The
            // Linedesk session the page makes there ends when the app redeems its code.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("cancelled")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
