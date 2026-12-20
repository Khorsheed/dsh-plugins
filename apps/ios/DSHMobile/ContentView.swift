import SwiftUI
import WebKit

enum MobileSheet: String, Identifiable {
    case settings, scan
    var id: String { rawValue }
}

@MainActor
final class BrowserState: ObservableObject {
    @Published var host: HostAddress?
    private(set) var connectionID = UUID()
    struct PendingRetry {
        let id = UUID()
        let seconds: Int
    }
    @Published var retry: PendingRetry?
    @Published var failure: ConnectionProblem?
    enum SignIn { case none, fallback, inline }
    @Published var signIn = SignIn.none
    @Published var canViewRequests = false
    @Published var canRequestPairing = false
    @Published var pairingPending = false
    @Published var pairingNotice: String?
    var pairOnArrival = false
    @Published var loading = false
    @Published var slowPage = false
    @Published var mobileAvailable = false
    @Published var chromeVisible = false
    @Published var sheet: MobileSheet?
    @Published var layoutDiagnostic = ""
    @Published var displayMode = "auto"
    @Published var pageBackground = UIColor.systemBackground
    weak var webView: WKWebView?
    var reloadPage: (() -> Void)?

    init() {
        #if DEBUG
        let initial = ProcessInfo.processInfo.environment["DSH_MOBILE_TEST_URL"] ?? UserDefaults.standard.string(forKey: "hostOrigin")
        #else
        let initial = UserDefaults.standard.string(forKey: "hostOrigin")
        #endif
        if let initial { try? connect(initial) }
    }

    func connect(_ value: String, pair: Bool = false) throws {
        #if DEBUG
        let address = try HostAddress(value, allowLoopbackHTTP: true)
        #else
        let address = try HostAddress(value)
        #endif
        if pair && address.loginURL != address.origin { throw HostAddress.Failure.invalid }
        resetPairing()
        pairOnArrival = pair
        retry = nil
        slowPage = false
        webView = nil
        reloadPage = nil
        connectionID = UUID()
        host = address
        failure = nil
        signIn = .none
        loading = true
        mobileAvailable = false
        chromeVisible = false
        layoutDiagnostic = ""
        UserDefaults.standard.set(address.origin.absoluteString, forKey: "hostOrigin")
    }

    func resetPairing() {
        canViewRequests = false
        canRequestPairing = false
        pairingPending = false
        pairingNotice = nil
        pairOnArrival = false
    }

    // Explicit user actions only. The host owns the code, expiry, cancellation and approval.
    func showPairing() {
        if let host, failure != nil {
            do { try connect(host.origin.absoluteString, pair: true) }
            catch { pairingNotice = error.localizedDescription; return }
            sheet = nil
            return
        }
        guard let webView, let url = webView.url, host?.contains(url) == true else { return }
        let script = canViewRequests
            ? "!window.dispatchEvent(new Event('dsh-mobile-pairing-settings', {cancelable:true}))"
            : HarnessWebView.Coordinator.requestPairing
        webView.evaluateJavaScript(script) { [weak self, weak webView] result, _ in
            guard let self, let webView, self.webView === webView else { return }
            if result as? Bool == true { self.sheet = nil }
            else { self.pairingNotice = "配对入口暂不可用，请重新载入主机页面。" }
        }
    }

    func disconnect() {
        resetPairing()
        retry = nil
        slowPage = false
        webView?.stopLoading()
        webView = nil
        reloadPage = nil
        host = nil
        failure = nil
        signIn = .none
        loading = false
        mobileAvailable = false
        chromeVisible = false
        layoutDiagnostic = ""
        UserDefaults.standard.removeObject(forKey: "hostOrigin")
    }

    func reload() {
        if (failure != nil || slowPage), let host {
            // A failed WebView may hold a stale history item or no process.
            // Replace only this view, keeping the default website data store.
            try? connect(host.origin.absoluteString)
        } else {
            reloadPage?()
        }
    }

    func clearLogin() async {
        // The App owns this website data store. This clears local cookies, not
        // server-side authorization or other browsers' sessions.
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        disconnect()
    }
}

struct ContentView: View {
    @StateObject private var browser = BrowserState()
    @AppStorage("appearance") private var appearance = "system"
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Group {
            if let host = browser.host {
                ZStack(alignment: .top) {
                    HarnessWebView(host: host, state: browser).id(browser.connectionID)
                        .disabled(browser.failure != nil).accessibilityHidden(browser.failure != nil)
                    if browser.loading && browser.failure == nil {
                        HStack(spacing: 10) {
                            ProgressView()
                            if browser.slowPage {
                                Text("已连接，正在加载页面…").font(.footnote)
                                Button("重新载入") { browser.reload() }.font(.footnote.bold())
                            }
                        }.padding(10).background(.regularMaterial, in: Capsule()).padding(.top, 6)
                    }
                    if let failure = browser.failure {
                        ConnectionPage(browser: browser, problem: failure)
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if let notice = browser.pairingNotice, browser.failure == nil && browser.signIn != .none {
                        Text(notice).font(.footnote).padding().frame(maxWidth: .infinity).background(.bar)
                    }
                    if browser.failure == nil && browser.signIn == .fallback {
                        HStack(spacing: 12) {
                            ScanLoginButton(browser: browser)
                            Button("连接设置", systemImage: "slider.horizontal.3") { browser.sheet = .settings }
                                .labelStyle(.iconOnly).foregroundStyle(HostStyle.ink).frame(minWidth: 44, minHeight: 44)
                        }
                        .frame(maxWidth: 480).padding(.horizontal, 20).padding(.vertical, 10)
                        .frame(maxWidth: .infinity).background(.bar)
                    } else if browser.failure == nil && browser.signIn == .none && !browser.chromeVisible {
                        HStack {
                            Text("DSH Mobile")
                            Spacer()
                            Button("连接设置", systemImage: "slider.horizontal.3") { browser.sheet = .settings }
                        }.font(.caption).padding(.horizontal, 16).padding(.vertical, 8).background(.bar)
                    }
                }
            } else { ConnectionPage(browser: browser, problem: nil) }
        }
        .background((browser.signIn == .none ? Color(uiColor: browser.pageBackground) : HostStyle.canvas).ignoresSafeArea())
        .tint(Color(red: 0.30, green: 0.42, blue: 1))
        .preferredColorScheme(appearance == "system" ? nil : appearance == "dark" ? .dark : .light)
        .sheet(item: $browser.sheet) { page in
            if page == .scan { ScanConnectionView(browser: browser) }
            else { ConnectionView(browser: browser).presentationDetents([.large]) }
        }
        .task(id: phase == .active && browser.sheet == nil ? browser.retry?.id : nil) {
            guard phase == .active, browser.sheet == nil, let retry = browser.retry else { return }
            do { try await Task.sleep(for: .seconds(retry.seconds)) } catch { return }
            guard !Task.isCancelled, browser.retry?.id == retry.id, browser.failure != nil,
                  browser.sheet == nil, UIApplication.shared.applicationState == .active else { return }
            browser.reloadPage?()
        }
        .onChange(of: phase) { _, newValue in
            if newValue == .active {
                if browser.failure != nil {
                    if browser.retry != nil && browser.sheet == nil { browser.reloadPage?() }
                    return
                }
                // Reconnect belongs to the official Client; this event
                // never replays a send/edit/withdraw command.
                browser.webView?.evaluateJavaScript("window.dispatchEvent(new Event('dsh-mobile-foreground'))", completionHandler: nil)
            }
        }
    }
}

// Mirror the host challenge even when the origin is unreachable.
private enum HostStyle {
    static let canvas = adaptive(0xfafafa, 0x171717)
    static let card = adaptive(0xffffff, 0x232324)
    static let ink = adaptive(0x222222, 0xeeeeee)
    static let inverse = adaptive(0xffffff, 0x222222)
    static let edge = ink.opacity(0.16)

    private static func adaptive(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }
}

private struct HostButton: ButtonStyle {
    var primary = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.medium))
            .foregroundStyle(primary ? HostStyle.inverse : HostStyle.ink)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(primary ? HostStyle.ink : .clear, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(HostStyle.edge, lineWidth: 0.5))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

private struct ScanLoginButton: View {
    let browser: BrowserState
    var primary = true

    var body: some View {
        Button("扫码登录", systemImage: "qrcode.viewfinder") { browser.sheet = .scan }
            .buttonStyle(HostButton(primary: primary))
            .accessibilityHint("扫描电脑「设置 → 远程连接」中的一次性二维码")
    }
}

private struct ConnectionPage: View {
    @ObservedObject var browser: BrowserState
    let problem: ConnectionProblem?
    @State private var pairingAddress = ""
    @State private var validation: String?

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Image(systemName: problem == nil ? "laptopcomputer" : "exclamationmark.icloud")
                        Text(browser.host?.authority ?? "DSH Mobile")
                            .lineLimit(1).truncationMode(.middle)
                        Spacer()
                        Button("连接设置", systemImage: "slider.horizontal.3") { browser.sheet = .settings }
                            .labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).foregroundStyle(HostStyle.ink.opacity(0.72))
                    Text(problem == nil ? "连接到此 Host" : problem == .login ? "需要重新登录" : "连接中断")
                        .font(.title3.weight(.medium)).accessibilityAddTraits(.isHeader)
                    Text(problem?.guidance ?? "输入电脑的 HTTPS 地址申请配对，再在已登录设备的「设置 → 远程连接」核对配对码并批准。")
                        .lineSpacing(4).foregroundStyle(HostStyle.ink.opacity(0.72))
                    if let retry = browser.retry {
                        Text("将在 \(retry.seconds) 秒后自动重连").font(.footnote).foregroundStyle(HostStyle.ink.opacity(0.72))
                    } else if problem != nil && browser.loading {
                        Text("正在重新连接…").font(.footnote).foregroundStyle(HostStyle.ink.opacity(0.72))
                    }
                    VStack(spacing: 12) {
                        if problem == nil {
                            TextField("https://", text: $pairingAddress)
                                .accessibilityLabel("主机 HTTPS 地址")
                                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                                .textFieldStyle(.roundedBorder)
                            Button("申请配对", systemImage: "link") {
                                do { try browser.connect(pairingAddress, pair: true) }
                                catch { validation = error.localizedDescription }
                            }.buttonStyle(HostButton())
                            if let validation { Text(validation).foregroundStyle(.red) }
                        } else {
                            if problem != .login {
                                Button(browser.host?.isInvitation == true ? "检查登录状态" : "重新连接",
                                       systemImage: "arrow.clockwise") { browser.reload() }
                                    .buttonStyle(HostButton())
                            }
                            Button("连接并申请配对", systemImage: "link") { browser.showPairing() }
                                .buttonStyle(HostButton(primary: problem == .login))
                        }
                        ScanLoginButton(browser: browser, primary: false)
                        Button { browser.sheet = .settings } label: {
                            Text(problem == nil ? "输入主机地址或登录链接" : "更换地址或输入登录链接")
                                .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    }
                    .padding(24).background(HostStyle.card, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(HostStyle.edge, lineWidth: 0.5))
                    .padding(.top, 4)
                }
                .font(.subheadline).foregroundStyle(HostStyle.ink)
                .frame(maxWidth: 360).padding(.horizontal, 16).padding(.vertical, 24)
                .frame(maxWidth: .infinity, minHeight: proxy.size.height)
            }
            .background(HostStyle.canvas.ignoresSafeArea())
        }
    }
}

struct ConnectionView: View {
    @ObservedObject var browser: BrowserState
    @State private var address = ""
    @State private var validation: String?
    @State private var clearConfirmation = false
    @AppStorage("appearance") private var appearance = "system"
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                if let host = browser.host {
                    Section("当前主机") {
                        Label(host.origin.host ?? "Harness", systemImage: "laptopcomputer")
                        Text(host.origin.absoluteString).font(.footnote).foregroundStyle(.secondary)
                        Text(browser.mobileAvailable ? "移动插件已连接" : "尚未检测到移动插件").font(.footnote)
                        Button("重新载入") { browser.reload(); dismiss() }
                    }
                }
                if browser.canViewRequests || browser.canRequestPairing || (browser.host != nil && browser.failure != nil) {
                    Section {
                        Button(browser.failure != nil ? "连接并申请配对" : browser.canViewRequests ? "查看配对申请" :
                               browser.pairingPending ? "查看我的配对码" : "申请配对", systemImage: "link") {
                            browser.showPairing()
                        }
                        if let notice = browser.pairingNotice { Text(notice).foregroundStyle(.secondary) }
                    } header: { Text("设备配对") } footer: {
                        Text(browser.canViewRequests ? "核对两台设备上的配对码，只批准你认识的设备。" : "在已登录设备的「设置 → 远程连接」核对配对码并批准。")
                    }
                }
                Section {
                    if browser.host != nil { ScanLoginButton(browser: browser, primary: false) }
                    SecureField("主机地址或官方登录链接", text: $address)
                        .textContentType(.none).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    Button("使用上面的地址申请配对") {
                        do { try browser.connect(address, pair: true); address = ""; dismiss() }
                        catch { validation = error.localizedDescription }
                    }.disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    Button("连接主机") {
                        do {
                            try browser.connect(address)
                            address = ""
                            dismiss()
                        } catch { validation = error.localizedDescription }
                    }.disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } header: { Text("连接") } footer: { Text("配对只需输入主机根地址。使用登录链接时，请点「连接主机」。仅保存主机地址。") }
                if let validation { Section { Text(validation).foregroundStyle(.red) } }
                Section("此设备") {
                    if browser.mobileAvailable {
                        Picker("布局", selection: Binding(get: { browser.displayMode }, set: { mode in
                            guard ["auto", "mobile", "desktop"].contains(mode) else { return }
                            browser.displayMode = mode
                            browser.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('dsh-mobile-display', {detail:{mode:'\(mode)'}}))", completionHandler: nil)
                        })) {
                            Text("跟随屏幕尺寸").tag("auto")
                            Text("移动布局").tag("mobile")
                            Text("桌面布局").tag("desktop")
                        }
                    }
                    Picker("外观", selection: $appearance) {
                        Text("跟随系统").tag("system")
                        Text("浅色").tag("light")
                        Text("深色").tag("dark")
                    }
                }
                if browser.host != nil {
                    Section {
                        Button("断开连接") { browser.disconnect(); dismiss() }
                        Button("清除本 App 的登录数据", role: .destructive) { clearConfirmation = true }
                    }
                }
                #if DEBUG
                if !browser.layoutDiagnostic.isEmpty {
                    Section("开发诊断") { Text(browser.layoutDiagnostic).font(.caption).foregroundStyle(.secondary) }
                }
                #endif
                Section { Text("电脑需保持唤醒和联网。跨网络访问使用已配置的 HTTPS 入口。").font(.footnote).foregroundStyle(.secondary) }
            }
            .navigationTitle(browser.host == nil ? "连接电脑" : "设置").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
            .confirmationDialog("清除本 App 的登录和缓存？", isPresented: $clearConfirmation, titleVisibility: .visible) {
                Button("清除", role: .destructive) { Task { await browser.clearLogin(); dismiss() } }
            } message: { Text("不会删除电脑上的会话，也不会撤销其他设备的登录。") }
        }
    }
}
