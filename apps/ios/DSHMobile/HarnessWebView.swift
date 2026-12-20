import SwiftUI
import WebKit
import UIKit.UIGestureRecognizerSubclass

// Keep preview ink outside WebKit's compositing tree. The transparent view
// never participates in hit testing, even while the web process is stalled.
final class BrowserSurface: UIView {
    let browser: WKWebView
    let overlay = UIView()
    init(_ browser: WKWebView) {
        self.browser = browser
        super.init(frame: .zero)
        overlay.isUserInteractionEnabled = false
        overlay.clipsToBounds = true
        for child in [browser, overlay] {
            child.frame = bounds
            child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(child)
        }
    }
    required init?(coder: NSCoder) { nil }
}

struct HarnessWebView: UIViewRepresentable {
    let host: HostAddress
    @ObservedObject var state: BrowserState

    func makeCoordinator() -> Coordinator { Coordinator(host: host, state: state) }

    func makeUIView(context: Context) -> BrowserSurface {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        // Append to WebKit's mobile identity. Older hosts ignore this capability.
        config.applicationNameForUserAgent = (config.applicationNameForUserAgent ?? "") + " DSHMobileCache/1"
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__DSH_MOBILE_SHELL__ = Object.freeze({ bridgeVersion: 1, capabilities: Object.freeze(['settings', 'scan', 'pencilDoubleTap', 'pencilPreview', 'pairingSettings']) });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(context.coordinator, name: "dshMobile")
        let view = WKWebView(frame: .zero, configuration: config)
        let pencilInteraction = UIPencilInteraction()
        pencilInteraction.delegate = context.coordinator
        view.addInteraction(pencilInteraction)
        let surface = BrowserSurface(view)
        surface.addGestureRecognizer(context.coordinator.ink)
        context.coordinator.ink.overlay = surface.overlay
        context.coordinator.pencilInteraction = pencilInteraction
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.bounces = false
        view.isOpaque = false
        view.backgroundColor = state.pageBackground
        view.allowsBackForwardNavigationGestures = true
        #if DEBUG
        view.isInspectable = true
        #endif
        let coordinator = context.coordinator
        state.webView = view
        state.reloadPage = { [weak coordinator, weak view] in
            guard let view else { return }
            coordinator?.reload(view)
        }
        coordinator.loadConnection(view)
        return surface
    }

    func updateUIView(_ view: BrowserSurface, context: Context) {}

    static func dismantleUIView(_ surface: BrowserSurface, coordinator: Coordinator) {
        let view = surface.browser
        coordinator.navigationWatch?.cancel()
        if coordinator.state.webView === view {
            coordinator.state.webView = nil
            coordinator.state.reloadPage = nil
        }
        if let pencilInteraction = coordinator.pencilInteraction { view.removeInteraction(pencilInteraction) }
        coordinator.pencilInteraction = nil
        coordinator.ink.clear()
        surface.removeGestureRecognizer(coordinator.ink)
        view.configuration.userContentController.removeScriptMessageHandler(forName: "dshMobile")
        view.configuration.userContentController.removeAllUserScripts()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIPencilInteractionDelegate {
        let host: HostAddress
        let state: BrowserState
        fileprivate let ink = PencilPreview()
        var pencilInteraction: UIPencilInteraction?
        var navigationWatch: Task<Void, Never>?
        private var activeNavigation: WKNavigation?
        private var committed = false
        private var canRetryConnection = false
        private var responseRejected = false
        private var requestOnArrival = false
        private var recovery = HostRecovery()
        private var reachedRoot = false
        private var recovering = false
        init(host: HostAddress, state: BrowserState) { self.host = host; self.state = state }

        func reload(_ webView: WKWebView) {
            guard state.webView === webView else { return }
            requestOnArrival = false
            if state.failure != nil || host.isInvitation {
                reachedRoot = true
                recovering = state.failure != nil
                state.retry = nil
                state.loading = true
                track(webView.load(URLRequest(url: host.origin)), in: webView)
            } else if let current = webView.backForwardList.currentItem, host.contains(current.url) {
                track(webView.reload(), in: webView)
            } else {
                loadConnection(webView)
            }
        }

        func loadConnection(_ webView: WKWebView, canRetry: Bool = true) {
            let request = URLRequest(url: host.loginURL)
            track(webView.load(request), in: webView, canRetry: canRetry && !host.isInvitation && host.loginURL != host.origin)
        }

        private func track(_ navigation: WKNavigation?, in webView: WKWebView, canRetry: Bool = false) {
            state.retry = nil
            guard let navigation else { showFailure(.unavailable); return }
            activeNavigation = navigation
            committed = false
            responseRejected = false
            canRetryConnection = canRetry
            watchNavigation(navigation, in: webView)
        }

        private func watchNavigation(_ navigation: WKNavigation, in webView: WKWebView) {
            navigationWatch?.cancel()
            navigationWatch = Task { @MainActor [weak self, weak webView] in
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
                guard let self, let webView, !Task.isCancelled,
                      self.state.webView === webView, self.activeNavigation === navigation,
                      !self.responseRejected, !self.state.mobileAvailable else { return }
                #if DEBUG
                print("DSH navigation deadline: committed=\(self.committed)")
                #endif
                if self.retryConnection(webView) { return }
                if let problem = HostRecovery.deadlineFailure(committed: self.committed) {
                    self.showFailure(problem)
                } else {
                    // Give large versioned bundles time to finish. A real network
                    // failure will still reach didFail even after this deadline.
                    self.state.slowPage = true
                    #if DEBUG
                    self.logResourceProgress(webView)
                    #endif
                }
            }
        }

        #if DEBUG
        // Anonymous counters only. Never log URLs, page text or tokens.
        private func logResourceProgress(_ webView: WKWebView) {
            webView.evaluateJavaScript("""
                (() => {
                  const entries = performance.getEntriesByType('resource')
                  return JSON.stringify({resources: entries.length,
                    bytes: entries.reduce((n,e) => n + (e.transferSize || 0),0),
                    boot: !!document.querySelector('[data-dsh-boot]'),
                    spinner: !!document.querySelector('[data-dsh-boot-spinner]'),
                    document: document.readyState})
                })()
                """) { value, _ in
                if let counters = value as? String { print("DSH resource progress: \(counters)") }
            }
        }
        #endif

        private func showFailure(_ problem: ConnectionProblem) {
            navigationWatch?.cancel()
            requestOnArrival = false
            state.loading = false
            state.chromeVisible = false
            state.mobileAvailable = false
            state.failure = problem
            state.slowPage = false
            let delay = recovery.nextDelay(for: problem, cleanRoot: reachedRoot || host.loginURL == host.origin)
            state.retry = delay.map { BrowserState.PendingRetry(seconds: $0) }
        }

        private func retryConnection(_ webView: WKWebView) -> Bool {
            guard canRetryConnection, !committed, !responseRejected else { return false }
            #if DEBUG
            print("DSH retrying initial connection")
            #endif
            loadConnection(webView, canRetry: false)
            return true
        }

        // The app can be usable before WebKit finishes slow subresources.
        // A trusted bridge readiness signal also recovers a previously timed-out load.
        private func pageBecameReady() {
            guard !responseRejected else { return }
            navigationWatch?.cancel()
            navigationWatch = nil
            state.slowPage = false
            recovery = HostRecovery()
            recovering = false
            state.retry = nil
            state.loading = false
            state.failure = nil
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let webView = message.webView, state.webView === webView, message.frameInfo.isMainFrame,
                  let url = message.frameInfo.request.url, host.contains(url),
                  let body = message.body as? [String: Any], body["bridgeVersion"] as? Int == 1,
                  let type = body["type"] as? String else { return }
            if committed, !responseRejected, type == "inkReport" {
                let counts = ink.diagnostics
                #if DEBUG
                print("DSH Pencil counters: \(counts)")
                #endif
                webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('dsh-pencil-report',{detail:\(counts)}))", completionHandler: nil)
                return
            }
            if committed, !responseRejected, type == "inkSurface" || type == "inkPainted" {
                ink.receive(type, body)
                return
            }
            if type == "ready", committed, !responseRejected {
                pageBecameReady()
                state.signIn = .none
                state.mobileAvailable = true
                if let layout = body["layout"] as? [String: Any], let mode = layout["mode"] as? String,
                   ["auto", "mobile", "desktop"].contains(mode) { state.displayMode = mode }
                #if DEBUG
                if let layout = body["layout"] as? [String: Any], let anchors = body["anchors"] as? [String: Any] {
                    let active = layout["active"] as? Bool ?? false
                    let supported = layout["supported"] as? Bool ?? false
                    let mode = layout["mode"] as? String ?? "unknown"
                    state.layoutDiagnostic = "布局 \(active ? "mobile" : "desktop") · mode \(mode) · frame \(supported) · navigation \(body["navigation"] as? Bool ?? false) · anchors \(anchors)"
                    print("DSH mobile diagnostic: \(state.layoutDiagnostic)")
                }
                #endif
            }
            if type == "chrome" {
                state.chromeVisible = body["visible"] as? Bool ?? false
                state.webView?.allowsBackForwardNavigationGestures = !state.chromeVisible
                #if DEBUG
                print("DSH chrome visible: \(state.chromeVisible)")
                #endif
            }
            if type == "appearance", let rgb = body["background"] as? [Double], rgb.count == 3,
               rgb.allSatisfy({ $0.isFinite && $0 >= 0 && $0 <= 255 }) {
                let color = UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
                state.pageBackground = color
                state.webView?.backgroundColor = color
                state.webView?.scrollView.backgroundColor = color
                state.webView?.underPageBackgroundColor = color
            }
            if type == "pairingSettings", committed, !responseRejected {
                state.canViewRequests = body["available"] as? Bool == true
            }
            if type == "pairingStatus", state.signIn != .none, committed, !responseRejected {
                state.canRequestPairing = true
                state.pairingPending = body["pending"] as? Bool == true
            }
            if type == "settings" { state.sheet = .settings }
            if type == "scan" { state.sheet = .scan }
            if type == "unloaded" { state.resetPairing(); state.mobileAvailable = false; state.chromeVisible = false }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { decisionHandler(.cancel); return }
            #if DEBUG
            print("DSH navigation policy: sameOrigin=\(host.contains(url)) scheme=\(url.scheme ?? "none") kind=\(action.navigationType.rawValue)")
            #endif
            if action.targetFrame?.isMainFrame == false { decisionHandler(.allow); return }
            if host.contains(url) { decisionHandler(.allow); return }
            // An explicit external link opens outside the privileged host view.
            if action.navigationType == .linkActivated, ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "") {
                UIApplication.shared.open(url)
            }
            decisionHandler(.cancel)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            guard state.webView === webView else { return }
            ink.clear()
            if activeNavigation !== navigation { track(navigation, in: webView) }
            #if DEBUG
            print("DSH navigation started")
            #endif
            state.slowPage = false
            if !recovering { state.failure = nil }
            state.loading = true
            requestOnArrival = state.pairOnArrival || (requestOnArrival && !committed && webView.url == host.origin)
            state.resetPairing()
            state.signIn = .none
            state.mobileAvailable = false
            state.chromeVisible = false
            state.layoutDiagnostic = ""
        }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard state.webView === webView, activeNavigation === navigation else { return }
            committed = true
            // Cancel even a queued retry if the original request finally commits.
            state.retry = nil
            state.failure = nil
            state.loading = true
            recovering = false
            watchNavigation(navigation, in: webView)
            if webView.url == host.origin { reachedRoot = true }
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            #if DEBUG
            if response.isForMainFrame { print("DSH main response: \((response.response as? HTTPURLResponse)?.statusCode ?? 0)") }
            #endif
            if state.webView === webView, response.isForMainFrame,
               let http = response.response as? HTTPURLResponse {
                switch host.page(status: http.statusCode, url: http.url, mimeType: http.mimeType) {
                case .signIn: state.signIn = .fallback
                case .content: state.signIn = .none
                case .failed(let problem):
                    responseRejected = true
                    showFailure(problem)
                    decisionHandler(.cancel)
                    return
                }
            }
            decisionHandler(.allow)
        }
        // Only enhance the official challenge. Leave both forms, QR status and
        // credentials to the host. Unknown markup keeps the native fallback.
        static let requestPairing = """
        (() => {
          const action = document.querySelector('dsh-device-pairing #auth-pair-request');
          const panel = document.querySelector('dsh-device-pairing #auth-pair-panel');
          if (!action || !panel || document.querySelector('#auth-card')?.hidden) return false;
          // Never replace a pending request, even on a second tap in Settings.
          if (panel.hidden && !action.disabled) action.click();
          panel.scrollIntoView({block:'nearest'});
          return true;
        })()
        """

        private static let signInActions = """
        (() => {
          const card = document.querySelector('#auth-card.card');
          const methods = card?.querySelector(':scope > .methods');
          const title = card?.querySelector(':scope > #title');
          const bridge = window.webkit?.messageHandlers?.dshMobile;
          if (!methods || !title || !bridge) return false;
          if (card.querySelector('[data-ios-scan]')) return true;
          const zh = document.documentElement.lang.startsWith('zh');
          const action = (type, label, path) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('aria-label', label);
            button.addEventListener('click', () => bridge.postMessage({bridgeVersion: 1, type}));
            button.append(icon(path));
            return button;
          };
          const icon = path => {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('width', '19');
            svg.setAttribute('height', '19');
            svg.setAttribute('aria-hidden', 'true');
            const line = document.createElementNS(svg.namespaceURI, 'path');
            line.setAttribute('d', path);
            line.setAttribute('fill', 'none');
            line.setAttribute('stroke', 'currentColor');
            line.setAttribute('stroke-width', '1.7');
            line.setAttribute('stroke-linecap', 'round');
            line.setAttribute('stroke-linejoin', 'round');
            svg.append(line);
            return svg;
          };
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:14px;opacity:.72';
          const host = document.createElement('span');
          host.textContent = location.host;
          host.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
          const settings = action('settings', zh ? '连接设置' : 'Connection settings',
            'M3 7h5m4 0h9M3 17h10m4 0h4M10 4v6m5 4v6');
          settings.style.cssText = 'display:grid;place-items:center;width:44px;background:transparent;color:inherit';
          row.append(icon('M4 17V5h16v12M2 19h20'), host, settings);
          const pairing = methods.querySelector('dsh-device-pairing');
          const panel = pairing?.querySelector('#auth-pair-panel');
          const hasPairing = panel && pairing.querySelector('#auth-pair-request');
          if (hasPairing) {
            // Reorder visually only. Detaching the host element would cancel its polling.
            pairing.style.order = '-1';
            const sync = () => bridge.postMessage({ bridgeVersion: 1, type: 'pairingStatus',
              pending: !panel.hidden && panel.dataset.state === 'waiting' });
            new MutationObserver(sync).observe(panel, {attributes:true, attributeFilter:['hidden','data-state']});
            sync();
          }
          const label = zh ? '扫码登录' : 'Scan to sign in';
          const scan = action('scan', label,
            'M8 3H4v5m12-5h4v5M4 16v5h4m12-5v5h-4M3 12h18');
          scan.dataset.iosScan = '';
          scan.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:8px;margin:4px 0';
          scan.append(label);
          // Leave the host in charge of validation and disabled/pending states.
          const style = document.createElement('style');
          style.textContent = `
            #auth-card .methods {gap:16px}
            #auth-card #token-form:not(:focus-within) #token-submit,
            #auth-card .methods [data-ios-scan] {
              color:inherit;background:transparent;border:.5px solid color-mix(in srgb,currentColor 20%,transparent)
            }
            #auth-card button:active:not(:disabled) {opacity:.7}
          `;
          document.head.append(style);
          card.insertBefore(row, title);
          if (hasPairing) methods.prepend(scan);
          else card.insertBefore(scan, methods);
          return true;
        })()
        """

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard state.webView === webView, activeNavigation === navigation else { return }
            navigationWatch?.cancel()
            state.loading = false
            if let url = webView.url, host.contains(url) {
                pageBecameReady()
                // The response policy has already checked the HTML challenge.
                let shouldRequest = requestOnArrival && url == host.origin
                requestOnArrival = false
                if state.signIn == .fallback, !responseRejected {
                    webView.evaluateJavaScript(Self.signInActions) { [weak self, weak webView] result, _ in
                        guard let self, let webView, self.state.webView === webView,
                              self.activeNavigation === navigation, self.state.signIn == .fallback,
                              result as? Bool == true else { return }
                        self.state.signIn = .inline
                        if shouldRequest {
                            webView.evaluateJavaScript(Self.requestPairing) { [weak self] value, _ in
                                guard let self, self.activeNavigation === navigation else { return }
                                if value as? Bool != true {
                                    self.state.pairingNotice = "此主机未提供配对，请使用其他登录方式。"
                                }
                            }
                        }
                    }
                }
            }
            #if DEBUG
            print("DSH navigation finished")
            #endif
            #if DEBUG
            Task { @MainActor [weak webView] in
                try? await Task.sleep(for: .seconds(2))
                let probe = """
                (() => {
                  const q = s => document.querySelector(s);
                  const rect = e => e ? {top:Math.round(e.getBoundingClientRect().top),bottom:Math.round(e.getBoundingClientRect().bottom),height:Math.round(e.getBoundingClientRect().height)} : null;
                  return JSON.stringify({errors:Array.from(document.querySelectorAll('[data-slot-error]')).map(e=>e.getAttribute('data-slot-error')),
                    toolbar:!!q('[data-mobile-toolbar]'),library:!!q('[data-mobile-library]'),welcome:!!q('[data-mobile-welcome]'),
                    phase:q('[data-slot="main.conversation"] [data-phase]')?.dataset.phase,
                    frame:rect(q('[data-mobile-frame]')),composer:rect(q('[data-composer-card]')),context:rect(q('[data-mobile-context-row]')),
                    stats:rect(q('[data-composer-stats]')),viewport:Math.round(window.visualViewport?.height || innerHeight)});
                })()
                """
                webView?.evaluateJavaScript(probe) { value, _ in
                    if let value { print("DSH rendered surface: \(value)") }
                }
            }
            #endif
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            fail(error, navigation: navigation, in: webView)
        }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            fail(error, navigation: navigation, in: webView)
        }
        private func fail(_ error: Error, navigation: WKNavigation?, in webView: WKWebView) {
            guard state.webView === webView, activeNavigation === navigation else { return }
            let failure = error as NSError
            #if DEBUG
            print("DSH navigation failed: code=\(failure.code)")
            #endif
            // Rejecting a response generates a subsequent policy-cancellation error.
            // Preserve the recovery guidance instead of replacing it.
            if responseRejected || (failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled) { return }
            if failure.domain == NSURLErrorDomain,
               [NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
                NSURLErrorNetworkConnectionLost, NSURLErrorDNSLookupFailed].contains(failure.code),
               retryConnection(webView) { return }
            showFailure(.network(failure))
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            guard state.webView === webView else { return }
            ink.clear()
            showFailure(.interrupted)
        }

        @available(iOS 17.5, *)
        func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
            let action = UIPencilInteraction.preferredTapAction
            guard action == .switchEraser || action == .switchPrevious,
                  let webView = state.webView, let url = webView.url, host.contains(url) else { return }
            webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('dsh-mobile-pencil-double-tap', { detail: { version: 1 } }))", completionHandler: nil)
        }
    }
}

// Observe only. WebKit still owns all input, document edits and persistence.
// A stalled WebContent process cannot delay the UI process's temporary ink.
@MainActor
private final class PencilPreview: UIGestureRecognizer {
    private struct Paper {
        let clip: CGRect
        let color: CGColor
        let width: CGFloat
    }
    private struct Trace {
        let id: Int
        let clip: CGRect
        let layer = CAShapeLayer()
        let path = UIBezierPath()
    }
    weak var overlay: UIView?
    private var contacts = 0, previews = 0, acknowledgements = 0, worstDelivery = 0

    var diagnostics: [Int] { [papers.count, contacts, previews, acknowledgements, worstDelivery] }

    private var papers: [Int: Paper] = [:]
    private var pending: [Trace] = []
    private var live: Trace?

    init() {
        super.init(target: nil, action: nil)
        allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

    func clear() {
        contacts = 0
        previews = 0
        acknowledgements = 0
        worstDelivery = 0
        papers.removeAll()
        live?.layer.removeFromSuperlayer()
        live = nil
        pending.forEach { $0.layer.removeFromSuperlayer() }
        pending.removeAll()
    }

    func receive(_ type: String, _ body: [String: Any]) {
        guard let id = body["id"] as? Int, let view else { return }
        if type == "inkPainted" {
            if let index = pending.firstIndex(where: { $0.id == id }) {
                acknowledgements += 1
                pending.remove(at: index).layer.removeFromSuperlayer()
            }
            return
        }
        papers[id] = nil
        if live?.id == id { live?.layer.removeFromSuperlayer(); live = nil }
        pending.removeAll { trace in
            guard trace.id == id else { return false }
            trace.layer.removeFromSuperlayer()
            return true
        }
        guard papers.count < 32, let values = body["geometry"] as? [Double], values.count == 6,
              values.allSatisfy({ $0.isFinite && $0 >= 0 && $0 < 100_000 }),
              values[4] >= 1, values[5] > 0, let rgb = body["rgb"] as? Int,
              (0...0xffffff).contains(rgb) else { return }
        let scale = view.bounds.width / values[4]
        let rect = CGRect(x: values[0] * scale, y: values[1] * scale,
                          width: values[2] * scale, height: values[3] * scale).intersection(view.bounds)
        guard !rect.isEmpty else { return }
        let color = UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                            blue: CGFloat(rgb & 255) / 255, alpha: 0.94)
        papers[id] = Paper(clip: rect, color: color.cgColor, width: min(48, max(0.5, values[5] * scale)))
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let view, let overlay, let touch = touches.first, touch.type == .pencil else { state = .failed; return }
        contacts += 1
        worstDelivery = max(worstDelivery, Int((ProcessInfo.processInfo.systemUptime - touch.timestamp) * 1000))
        guard let (id, paper) = papers.first(where: { $0.value.clip.contains(touch.preciseLocation(in: view)) })
        else { state = .failed; return }
        previews += 1
        let trace = Trace(id: id, clip: paper.clip)
        trace.layer.contentsScale = overlay.traitCollection.displayScale
        trace.layer.masksToBounds = true
        trace.layer.fillColor = nil
        trace.layer.strokeColor = paper.color
        trace.layer.lineWidth = paper.width
        trace.layer.lineCap = .round
        trace.layer.lineJoin = .round
        trace.layer.actions = ["path": NSNull(), "bounds": NSNull(), "position": NSNull()]
        overlay.layer.addSublayer(trace.layer)
        live = trace
        append(touch, event)
    }

    private func append(_ touch: UITouch, _ event: UIEvent) {
        guard let trace = live, let view else { return }
        for sample in event.coalescedTouches(for: touch) ?? [touch] {
            let p = sample.preciseLocation(in: view)
            if trace.path.isEmpty { trace.path.move(to: CGPoint(x: p.x + 0.01, y: p.y)) }
            trace.path.addLine(to: p)
        }
        // A trace needs only its painted pixels, even on a full-screen Retina paper.
        let pad = trace.layer.lineWidth / 2 + 1
        let dirty = trace.path.bounds.insetBy(dx: -pad, dy: -pad).integral.intersection(trace.clip)
        guard !dirty.isEmpty else { return }
        trace.layer.bounds = dirty
        trace.layer.position = CGPoint(x: dirty.midX, y: dirty.midY)
        trace.layer.path = trace.path.cgPath
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { append(touch, event) }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        defer { state = .failed }
        guard let trace = live, let touch = touches.first else { return }
        append(touch, event)
        live = nil
        if pending.count >= 48 { pending.removeFirst().layer.removeFromSuperlayer() }
        pending.append(trace)
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak layer = trace.layer] in
            layer?.removeFromSuperlayer()
            self?.pending.removeAll { $0.layer === layer }
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = .failed
    }

    override func reset() {
        live?.layer.removeFromSuperlayer()
        live = nil
        super.reset()
    }
}
