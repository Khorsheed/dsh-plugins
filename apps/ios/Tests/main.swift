import Foundation

var checks = 0
func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
    precondition(condition(), message); checks += 1
}
func rejects(_ input: String, debug: Bool = false) {
    do { _ = try HostAddress(input, allowLoopbackHTTP: debug); fatalError("Accepted invalid address") }
    catch { checks += 1 }
}
let address = try HostAddress("https://host.example/?token=test-login")
expect(address.origin.absoluteString == "https://host.example/", "Credential must not enter saved origin")
expect(address.loginURL.query == "token=test-login", "Official login exchange must receive token")
expect(address.contains(URL(string: "https://host.example:443/api")!), "Default HTTPS port")
expect(!address.contains(URL(string: "https://other.example/")!), "Foreign host denied")
expect(!address.contains(URL(string: "http://host.example/")!), "Downgrade denied")
expect(!address.contains(URL(string: "https://host.example:8443/")!), "Foreign port denied")
for input in ["file:///a", "javascript:alert(1)", "http://host.example", "https://user:pass@host.example", "https://host.example/path", "https://host.example/#fragment", "https://host.example/?token=", "https://host.example/?token=a&token=b", "https://host.example/?redirect=x", "https://host.example:0", "https://host.example:65536"] { rejects(input) }
rejects("http://127.0.0.1:3181")
rejects("http://192.168.1.2:3080", debug: true)
let debugAddress = try HostAddress("http://127.0.0.1:3181", allowLoopbackHTTP: true)
expect(debugAddress.origin.port == 3181, "Debug permits loopback only")
// QR payloads use the same strict HTTPS parser, never an arbitrary deep-link opener.
for code in ["dsh://pair?token=x", "https://host.example/?token=a&redirect=https://other.example", "https://host.example/login", "https://host.example/?token=a#other"] { rejects(code) }
let scanned = try HostAddress("  https://host.example:8443/?token=qr-example  ")
expect(scanned.origin.absoluteString == "https://host.example:8443/", "QR preview contains authority only")
expect(scanned.loginURL.query == "token=qr-example", "QR login stays available for explicit confirmation")
let secret = String(repeating: "a", count: 41) + "_-"
let base = "https://host.example:8443/"
let invitation = try HostAddress(base + "?login=qr#" + secret)
expect(invitation.authority == "host.example:8443", "Recovery identifies the host and port without secrets")
expect(invitation.isInvitation && !address.isInvitation, "Only QR invitations are single use")
expect(invitation.loginURL.fragment == secret, "WebKit receives the invitation")
expect(invitation.origin.absoluteString == base, "Preview and reload omit both query and fragment")
expect(invitation.isSignInPage(invitation.origin, mimeType: "text/html"), "Render the pairing page")
for url in [base + "api", base + "?other=1", "https://other.example/", "https://host.example/"] {
    expect(!invitation.isSignInPage(URL(string: url), mimeType: "text/html"), "Only same-origin root")
}
expect(!invitation.isSignInPage(invitation.origin, mimeType: "application/json"), "Reject non-HTML 401")
for tail in ["?login=qr", "?login=qr#", "?login=qr#short", "?login=qr#" + secret + "a",
             "?login=qr&token=a#" + secret, "?login=qr&login=qr#" + secret,
             "?login=qr#" + String(secret.dropLast()) + "/", "#" + secret] { rejects(base + tail) }
expect(address.page(status: 401, url: address.origin, mimeType: "text/html") == .signIn, "Show scan alongside pairing")
expect(address.page(status: 200, url: address.origin, mimeType: "text/html") == .content, "No scan bar after sign-in")
expect(invitation.page(status: 200, url: invitation.loginURL, mimeType: "text/html") == .signIn, "Offer another scan on the invitation page")
expect(address.page(status: 401, url: address.loginURL, mimeType: "text/html") == .failed(.login), "Expired credential")
expect(address.page(status: 401, url: address.origin, mimeType: "application/json") == .failed(.login), "Non-page rejection")
expect(address.page(status: 503, url: address.origin, mimeType: "text/html") == .failed(.service(503)), "Gateway unavailable")
for (code, cause) in [(NSURLErrorNotConnectedToInternet, ConnectionProblem.offline), (NSURLErrorCannotFindHost, .address),
                      (NSURLErrorTimedOut, .timeout), (NSURLErrorServerCertificateUntrusted, .certificate)] {
    let error = NSError(domain: NSURLErrorDomain, code: code, userInfo: [NSLocalizedDescriptionKey: invitation.loginURL.absoluteString])
    expect(ConnectionProblem.network(error) == cause, "Choose relevant recovery")
    expect(!cause.guidance.contains(secret), "Do not display the failing URL")
}
var recovery = HostRecovery()
for problem in [ConnectionProblem.login, .certificate, .service(403), .service(404), .service(501)] {
    expect(recovery.nextDelay(for: problem, cleanRoot: true) == nil, "Permanent errors stop recovery")
}
expect(recovery.nextDelay(for: .timeout, cleanRoot: false) == nil, "Never replay an invitation")
for delay in [2, 4, 8, 15, 30, 30] {
    expect(recovery.nextDelay(for: .service(503), cleanRoot: true) == delay, "Capped recovery after restart")
}
recovery = HostRecovery()
expect(HostRecovery.deadlineFailure(committed: true) == nil, "Do not replace a slow committed page")
expect(HostRecovery.deadlineFailure(committed: false) == .timeout, "Recover a stalled initial request")
for problem in [ConnectionProblem.unavailable, .offline, .address, .interrupted, .service(502), .service(504)] {
    expect(recovery.nextDelay(for: problem, cleanRoot: true) != nil, "Recover transient failures")
}
print("HostAddress: \(checks) checks passed")
