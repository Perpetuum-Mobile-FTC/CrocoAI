import Capacitor
import WebKit

/// Capacitor's bridge view controller, with camera/microphone (getUserMedia, used by /scaneaza)
/// granted only to the CrocoAI origin. Capacitor's own handler grants them to any origin.
class MainViewController: CAPBridgeViewController {
    private var mediaGate: MediaCaptureGate? // WKWebView keeps its uiDelegate weak

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(CrocoRecorderPlugin()) // local plugin (Plugins/), not found by pod auto-registration
        guard let webView = webView, let capacitorDelegate = webView.uiDelegate else { return }
        let gate = MediaCaptureGate(forwardingTo: capacitorDelegate)
        mediaGate = gate
        webView.uiDelegate = gate
    }
}

/// Forwards every WKUIDelegate call (alerts, window.open, ...) to Capacitor's handler, except the media capture decision.
final class MediaCaptureGate: NSObject, WKUIDelegate {
    static let host = "crocoai.perpetuummobile.tech"
    private let next: WKUIDelegate

    init(forwardingTo next: WKUIDelegate) {
        self.next = next
    }

    override func responds(to aSelector: Selector!) -> Bool {
        return super.responds(to: aSelector) || next.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        return next.responds(to: aSelector) ? next : nil
    }

    @available(iOS 15, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = origin.protocol == "https" && origin.host == Self.host && (origin.port == 0 || origin.port == 443)
        decisionHandler(ours ? .grant : .deny)
    }
}
