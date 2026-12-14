import SwiftUI
import WebKit

struct HarnessWebView: UIViewRepresentable {
    let host: HostAddress
    @ObservedObject var state: BrowserState

    func makeCoordinator() -> Coordinator { Coordinator(host: host, state: state) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__DSH_MOBILE_SHELL__ = Object.freeze({ bridgeVersion: 1, capabilities: Object.freeze(['settings', 'scan', 'pencilDoubleTap']) });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(context.coordinator, name: "dshMobile")
        let view = WKWebView(frame: .zero, configuration: config)
        let pencilInteraction = UIPencilInteraction()
        pencilInteraction.delegate = context.coordinator
        view.addInteraction(pencilInteraction)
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
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.navigationWatch?.cancel()
        if coordinator.state.webView === view {
            coordinator.state.webView = nil
            coordinator.state.reloadPage = nil
        }
        if let pencilInteraction = coordinator.pencilInteraction { view.removeInteraction(pencilInteraction) }
        coordinator.pencilInteraction = nil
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
        var pencilInteraction: UIPencilInteraction?
        var navigationWatch: Task<Void, Never>?
        private var activeNavigation: WKNavigation?
        private var committed = false
        private var canRetryConnection = false
        private var responseRejected = false
        init(host: HostAddress, state: BrowserState) { self.host = host; self.state = state }

        func reload(_ webView: WKWebView) {
            guard state.webView === webView else { return }
            state.failure = nil
            if host.isInvitation {
                track(webView.load(URLRequest(url: host.origin)), in: webView)
            } else if let current = webView.backForwardList.currentItem, host.contains(current.url) {
                track(webView.reload(), in: webView)
            } else {
                loadConnection(webView)
            }
        }

        func loadConnection(_ webView: WKWebView, canRetry: Bool = true) {
            track(webView.load(URLRequest(url: host.loginURL)), in: webView, canRetry: canRetry && !host.isInvitation)
        }

        private func track(_ navigation: WKNavigation?, in webView: WKWebView, canRetry: Bool = false) {
            guard let navigation else { return }
            activeNavigation = navigation
            committed = false
            responseRejected = false
            canRetryConnection = canRetry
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
                // Keep WebKit running so a slow document or resource can still finish.
                self.state.loading = false
                self.state.chromeVisible = false
                self.state.failure = .timeout
            }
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
            state.loading = false
            state.failure = nil
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let webView = message.webView, state.webView === webView, message.frameInfo.isMainFrame,
                  let url = message.frameInfo.request.url, host.contains(url),
                  let body = message.body as? [String: Any], body["bridgeVersion"] as? Int == 1,
                  let type = body["type"] as? String else { return }
            if type == "ready", committed, !responseRejected {
                pageBecameReady()
                state.signIn = false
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
            if type == "settings" { state.sheet = .settings }
            if type == "scan" { state.sheet = .scan }
            if type == "unloaded" { state.mobileAvailable = false; state.chromeVisible = false }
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
            if activeNavigation !== navigation { track(navigation, in: webView) }
            #if DEBUG
            print("DSH navigation started")
            #endif
            state.failure = nil
            state.loading = true
            state.signIn = false
            state.mobileAvailable = false
            state.chromeVisible = false
            state.layoutDiagnostic = ""
        }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard state.webView === webView, activeNavigation === navigation else { return }
            committed = true
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            #if DEBUG
            if response.isForMainFrame { print("DSH main response: \((response.response as? HTTPURLResponse)?.statusCode ?? 0)") }
            #endif
            if state.webView === webView, response.isForMainFrame,
               let http = response.response as? HTTPURLResponse {
                switch host.page(status: http.statusCode, url: http.url, mimeType: http.mimeType) {
                case .signIn: state.signIn = true
                case .content: state.signIn = false
                case .failed(let problem):
                    responseRejected = true
                    navigationWatch?.cancel()
                    state.loading = false
                    state.chromeVisible = false
                    state.mobileAvailable = false
                    state.failure = problem
                    decisionHandler(.cancel)
                    return
                }
            }
            decisionHandler(.allow)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard state.webView === webView, activeNavigation === navigation else { return }
            navigationWatch?.cancel()
            state.loading = false
            if let url = webView.url, host.contains(url) { pageBecameReady() }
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
            navigationWatch?.cancel()
            state.loading = false
            state.chromeVisible = false
            // Network errors may embed an authenticated URL; display no raw error text.
            state.failure = .network(failure)
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            guard state.webView === webView else { return }
            navigationWatch?.cancel()
            state.loading = false
            state.chromeVisible = false
            state.mobileAvailable = false
            state.failure = .interrupted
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
