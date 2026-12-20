import Foundation

/// Only the configured host receives the WebView's native message bridge.
struct HostAddress: Equatable {
    let loginURL: URL
    let origin: URL
    let isInvitation: Bool

    var authority: String {
        (origin.host() ?? "") + (origin.port.map { ":\($0)" } ?? "")
    }

    /// The anonymous root intentionally returns a 401 HTML page with pairing controls.
    func isSignInPage(_ url: URL?, mimeType: String?) -> Bool {
        guard let url, contains(url), url.path == "/", mimeType?.lowercased() == "text/html" else { return false }
        return url.query == nil
    }

    enum Failure: LocalizedError {
        case invalid, insecure
        var errorDescription: String? {
            switch self {
            case .invalid: return String(localized: "请输入完整的主机 HTTPS 地址或官方登录链接。")
            case .insecure: return String(localized: "请使用 HTTPS 安全连接。")
            }
        }
    }

    init(_ text: String, allowLoopbackHTTP: Bool = false) throws {
        guard var parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.port.map({ (1...65535).contains($0) }) ?? true else { throw Failure.invalid }
        // The official invitation carries a base64url-encoded 32-byte secret.
        if parts.percentEncodedQuery == "login=qr" {
            guard let secret = parts.percentEncodedFragment, secret.utf8.count == 43,
                  secret.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
            else { throw Failure.invalid }
            isInvitation = true
        } else {
            guard parts.fragment == nil,
                  parts.queryItems?.allSatisfy({ $0.name == "token" && !($0.value ?? "").isEmpty }) ?? true,
                  (parts.queryItems?.count ?? 0) <= 1 else { throw Failure.invalid }
            isInvitation = false
        }
        let local = ["localhost", "127.0.0.1", "[::1]", "::1"].contains(host.lowercased())
        guard parts.scheme?.lowercased() == "https" ||
                (allowLoopbackHTTP && local && parts.scheme?.lowercased() == "http") else { throw Failure.insecure }
        parts.path = "/"
        guard let login = parts.url else { throw Failure.invalid }
        loginURL = login
        parts.query = nil
        parts.fragment = nil
        guard let clean = parts.url else { throw Failure.invalid }
        origin = clean
    }

    func contains(_ url: URL) -> Bool {
        func port(_ url: URL) -> Int { url.port ?? (url.scheme == "https" ? 443 : 80) }
        return url.scheme?.lowercased() == origin.scheme?.lowercased()
            && url.host?.lowercased() == origin.host?.lowercased() && port(url) == port(origin)
    }
}

/// Classify main-frame responses only. Never include a request URL or an
/// underlying WebKit error in text shown to the user.
enum ConnectionProblem: Equatable {
    case offline, address, timeout, certificate, login, service(Int), interrupted, unavailable

    var guidance: String {
        switch self {
        case .offline: return String(localized: "设备已离线。请连接 Wi-Fi 或蜂窝网络后重试。")
        case .address: return String(localized: "找不到主机。请核对地址，或在电脑的「设置 → 远程连接」生成新二维码。")
        case .timeout: return String(localized: "连接超时。请确认电脑已唤醒且远程地址可访问。配对也需要先连上主机。")
        case .certificate: return String(localized: "无法验证安全连接。请核对主机地址，并检查电脑端的 HTTPS 证书。")
        case .login: return String(localized: "登录未通过。请申请配对、扫描新二维码，或输入新的登录链接。")
        case .service(let status): return String(localized: "服务暂时不可用（HTTP \(status)）。请检查电脑上的服务和远程入口后重试。")
        case .interrupted: return String(localized: "页面已暂停。请重新连接以恢复会话。")
        case .unavailable: return String(localized: "无法连接主机。请确认电脑上的服务已启动。如果地址已变更，请重新扫码。")
        }
    }

    static func network(_ error: NSError) -> Self {
        guard error.domain == NSURLErrorDomain else { return .unavailable }
        switch error.code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed: return .offline
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: return .address
        case NSURLErrorTimedOut: return .timeout
        case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateHasBadDate,
             NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasUnknownRoot,
             NSURLErrorServerCertificateNotYetValid: return .certificate
        default: return .unavailable
        }
    }
}

extension HostAddress {
    enum Page: Equatable {
        case content, signIn, failed(ConnectionProblem)
    }

    func page(status: Int, url: URL?, mimeType: String?) -> Page {
        if status == 401 && isSignInPage(url, mimeType: mimeType) { return .signIn }
        if status == 401 || status == 403 { return .failed(.login) }
        if (500...599).contains(status) { return .failed(.service(status)) }
        if status == 200, let url, contains(url), url.path == "/", url.query == "login=qr",
           mimeType?.lowercased() == "text/html" { return .signIn }
        return .content
    }
}

/// Retry a clean root GET only. Leave authentication, certificates and
/// one-time invitations to explicit user action.
struct HostRecovery {
    private var attempt = 0
    // A time budget expiring during a download is not a navigation error.
    // Only an actual failure delegate callback may retry after commit.
    static func deadlineFailure(committed: Bool) -> ConnectionProblem? {
        committed ? nil : .timeout
    }

    mutating func nextDelay(for problem: ConnectionProblem, cleanRoot: Bool) -> Int? {
        guard cleanRoot else { return nil }
        switch problem {
        case .offline, .address, .timeout, .unavailable, .interrupted,
             .service(408), .service(500), .service(502), .service(503), .service(504):
            break
        default: return nil
        }
        let delays = [2, 4, 8, 15, 30]
        let delay = delays[attempt]
        attempt = min(attempt + 1, delays.count - 1)
        return delay
    }
}
