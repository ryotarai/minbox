import Foundation

// The server this app talks to: one base URL, kept in UserDefaults. Over Tailscale it is the https
// MagicDNS address `minbox start --tailscale` serves (https://<machine>.<tailnet>.ts.net:3125); a
// simulator on the same Mac can use http://127.0.0.1:<port> (or http://localhost:<port>).

enum ServerConfig {
    private static let key = "minbox.serverURL"

    static var saved: URL? {
        get { UserDefaults.standard.string(forKey: key).flatMap(URL.init(string:)) }
        set { UserDefaults.standard.set(newValue?.absoluteString, forKey: key) }
    }

    enum Problem: Error, Equatable, LocalizedError {
        case empty, invalid, insecure

        var errorDescription: String? {
            switch self {
            case .empty: "Enter your minbox server's address."
            case .invalid: "That is not a web address. It looks like https://mac.tailnet.ts.net:3125"
            case .insecure: "Use https. Plain http works only for this device or your local network (such as http://localhost in the simulator)."
            }
        }
    }

    /// The typed address as a base URL: a scheme is added when missing (https, or http for loopback),
    /// a trailing slash, a path, a query or a fragment are dropped.
    static func normalize(_ text: String) throws -> URL {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { throw Problem.empty }
        if !s.contains("://") {
            let host = s.split(separator: "/").first.map(String.init) ?? s
            s = (isLocal(host: host.split(separator: ":").first.map(String.init) ?? host) ? "http://" : "https://") + s
        }
        guard var c = URLComponents(string: s), let scheme = c.scheme?.lowercased(), let host = c.host, !host.isEmpty else { throw Problem.invalid }
        guard scheme == "https" || scheme == "http" else { throw Problem.invalid }
        if scheme == "http" && !isLocal(host: host) { throw Problem.insecure }
        c.scheme = scheme
        c.path = ""
        c.query = nil
        c.fragment = nil
        c.user = nil
        c.password = nil
        guard let url = c.url else { throw Problem.invalid }
        return url
    }

    /// Loopback and local-network names (the only ones plain http may reach).
    static func isLocal(host: String) -> Bool {
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if h == "localhost" || h == "::1" || h.hasSuffix(".local") { return true }
        let parts = h.split(separator: ".").compactMap { Int($0) }
        guard parts.count == 4 else { return false }
        switch (parts[0], parts[1]) {
        case (127, _), (10, _), (192, 168): return true
        case (172, 16...31): return true
        default: return false
        }
    }

    /// How a server is named in the app ("mac.tailnet.ts.net", "127.0.0.1:3125").
    static func label(_ url: URL) -> String {
        guard let host = url.host() else { return url.absoluteString }
        if let port = url.port { return "\(host):\(port)" }
        return host
    }
}
