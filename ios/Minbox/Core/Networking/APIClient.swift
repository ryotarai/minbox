import Foundation

// The HTTP client of one minbox server. Every call carries the device cookie (minbox_device) from the
// client's cookie storage, which REST, the event stream and (later) the terminal's WebSocket share. A
// 401 "unpaired" (the 12 h cookie expired, or the server restarted and forgot its sessions) signs in
// again with the device key, once, and repeats the call; a device the server no longer knows surfaces
// as `.deviceNotPaired`.
//
// Never set an Origin header: the server refuses a cross-origin Origin, and URLSession sends none (nor
// Sec-Fetch-*), which is what passes its guard.

enum APIError: Error, Equatable, LocalizedError {
    /// The server does not know this device (never paired, or revoked): pair again.
    case deviceNotPaired
    /// An answer named a request version that changed or closed since (409 request_conflict).
    case conflict(RequestConflict)
    /// Any other answer outside 2xx.
    case http(status: Int, code: String, message: String)
    /// The server could not be reached, or the connection broke.
    case transport(String)
    /// The body was not what the call expects.
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .deviceNotPaired: "This device is not paired with the server."
        case .conflict: "This changed — refreshed"
        case .http(let status, _, let message): message.isEmpty ? "The server answered \(status)." : message
        case .transport(let m): m
        case .decoding(let m): "Unexpected answer from the server: \(m)"
        }
    }

    var status: Int? {
        if case .http(let s, _, _) = self { return s }
        if case .conflict = self { return 409 }
        return nil
    }
}

/// The server's error body: {error, code?}.
struct ErrorBody: Decodable {
    var error: String
    var code: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        error = c.lenient(AnyKey("error"), "")
        code = c.lenient(AnyKey("code"), "")
    }
}

/// An empty JSON answer (or one whose body the caller does not read).
struct Empty: Codable, Sendable {
    init() {}
    init(from decoder: Decoder) throws {}
}

final class APIClient: Sendable {
    let baseURL: URL
    let session: URLSession
    let cookies: HTTPCookieStorage
    let auth: DeviceAuth

    /// cookies: the storage this client's calls (REST, events, WebSocket) share. A test passes its own
    /// to act as a second device.
    init(baseURL: URL, key: DeviceKey, cookies: HTTPCookieStorage = .shared) {
        self.baseURL = baseURL
        self.cookies = cookies
        let cfg = URLSessionConfiguration.default
        cfg.httpCookieStorage = cookies
        cfg.httpCookieAcceptPolicy = .always
        cfg.httpShouldSetCookies = true
        cfg.timeoutIntervalForRequest = 30
        cfg.waitsForConnectivity = false
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: cfg)
        auth = DeviceAuth(baseURL: baseURL, key: key, session: session)
    }

    // MARK: - Calls

    func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try await call("GET", path, query: query, body: nil as Empty?)
    }

    func post<T: Decodable, B: Encodable>(_ path: String, _ body: B) async throws -> T {
        try await call("POST", path, body: body)
    }

    func call<T: Decodable, B: Encodable>(_ method: String, _ path: String, query: [String: String] = [:], body: B?) async throws -> T {
        var req = URLRequest(url: url(path, query: query))
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            req.httpBody = try JSONEncoder().encode(body)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, _) = try await send(req)
        if T.self == Empty.self, data.isEmpty { return Empty() as! T }
        do {
            return try JSONDecoder().decode(T.self, from: data.isEmpty ? Data("{}".utf8) : data)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }

    /// Sends the request, signing in again on a 401 "unpaired" and repeating it once.
    func send(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, res) = try await perform(req)
        if res.statusCode == 401 {
            try await auth.signIn(force: true)
            let (d2, r2) = try await perform(req)
            if r2.statusCode == 401 { throw APIError.deviceNotPaired }
            return try check(d2, r2)
        }
        return try check(data, res)
    }

    /// A request for the server's event stream (GET /api/events), long-lived.
    func eventsRequest() -> URLRequest {
        var req = URLRequest(url: url("/api/events"))
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        // The server pings every 20 s: a connection silent for longer is dead.
        req.timeoutInterval = 50
        return req
    }

    func url(_ path: String, query: [String: String] = [:]) -> URL {
        var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        let base = c.path.hasSuffix("/") ? String(c.path.dropLast()) : c.path
        c.path = base + path
        let items = query.filter { !$0.value.isEmpty }.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        c.queryItems = items.isEmpty ? nil : items
        return c.url!
    }

    private func perform(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, res) = try await session.data(for: req)
            guard let http = res as? HTTPURLResponse else { throw APIError.transport("No HTTP answer") }
            return (data, http)
        } catch let e as APIError {
            throw e
        } catch is CancellationError {
            throw CancellationError()
        } catch let e as URLError where e.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.transport(error.localizedDescription)
        }
    }

    private func check(_ data: Data, _ res: HTTPURLResponse) throws -> (Data, HTTPURLResponse) {
        if (200..<300).contains(res.statusCode) { return (data, res) }
        if res.statusCode == 409, let c = try? JSONDecoder().decode(RequestConflict.self, from: data), c.code == "request_conflict" {
            throw APIError.conflict(c)
        }
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        if res.statusCode == 401 { throw APIError.deviceNotPaired }
        throw APIError.http(status: res.statusCode, code: body?.code ?? "", message: body?.error ?? "")
    }
}
