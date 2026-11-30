import Foundation

// Pairing and sign-in with the device key (docs/api-contract.md "Browser pairing"):
//
//   POST /api/devices/pair {public_key: base64 SPKI, name} → {request_id, code "482-913", fingerprint}
//   GET  /api/devices/pair/{id} → {status: pending | accepted | rejected | expired}   (10 minutes)
//   POST /api/devices/auth/challenge {fingerprint} → {challenge: base64 32 bytes, 60 s, single use}
//   POST /api/devices/auth {fingerprint, challenge, signature} → 200 + Set-Cookie minbox_device (12 h)
//
// The signature is ECDSA P-256 SHA-256 over the decoded challenge bytes, IEEE P1363 (r || s), base64.
// These routes are open (no cookie needed). Sign-ins are single-flight: concurrent 401s share one.

struct PairStart: Decodable, Hashable, Sendable {
    var requestId: String
    var code: String
    var fingerprint: String

    init(requestId: String, code: String, fingerprint: String) { self.requestId = requestId; self.code = code; self.fingerprint = fingerprint }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        requestId = c.lenient(AnyKey("request_id"), "")
        code = c.lenient(AnyKey("code"), "")
        fingerprint = c.lenient(AnyKey("fingerprint"), "")
    }
}

enum PairStatus: String, Sendable {
    case pending, accepted, rejected, expired
}

/// GET /api/devices/me: whether this client is trusted (its cookie is a paired device's).
struct DeviceMe: Decodable, Sendable {
    var trusted: Bool
    var deviceName: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        trusted = c.lenient(AnyKey("trusted"), false)
        let device: JSONValue? = c.lenient(AnyKey("device"))
        deviceName = device?["name"]?.string ?? ""
    }
}

actor DeviceAuth {
    let baseURL: URL
    let key: DeviceKey
    private let session: URLSession
    private var inflight: Task<Void, Error>?

    init(baseURL: URL, key: DeviceKey, session: URLSession) {
        self.baseURL = baseURL
        self.key = key
        self.session = session
    }

    nonisolated var fingerprint: String { key.fingerprint }

    /// Signs in (challenge, signature): the cookie lands in the session's cookie storage. Joins a sign-in
    /// already under way. Throws `.deviceNotPaired` when the server does not know the key.
    func signIn(force: Bool = false) async throws {
        if let inflight { return try await inflight.value }
        let t = Task { try await self.performSignIn() }
        inflight = t
        defer { inflight = nil }
        try await t.value
    }

    /// Asks to pair this device: the person accepts the code on a paired browser (Settings › Devices) or
    /// with `minbox pair accept <code>` in a terminal on the server's machine.
    func startPairing(name: String) async throws -> PairStart {
        struct Body: Encodable { var public_key: String; var name: String }
        let (data, res) = try await post("/api/devices/pair", Body(public_key: key.publicKeySPKI.base64EncodedString(), name: name))
        guard (200..<300).contains(res.statusCode) else { throw Self.error(data, res) }
        return try JSONDecoder().decode(PairStart.self, from: data)
    }

    func pairStatus(_ requestId: String) async throws -> PairStatus {
        struct Body: Decodable { var status: String }
        var req = URLRequest(url: url("/api/devices/pair/\(requestId)"))
        req.httpMethod = "GET"
        let (data, res) = try await fetch(req)
        if res.statusCode == 404 { return .expired }
        guard (200..<300).contains(res.statusCode) else { throw Self.error(data, res) }
        let b = try JSONDecoder().decode(Body.self, from: data)
        return PairStatus(rawValue: b.status) ?? .pending
    }

    /// GET /api/devices/me: reachable, and trusted with the current cookie?
    func me() async throws -> DeviceMe {
        var req = URLRequest(url: url("/api/devices/me"))
        req.httpMethod = "GET"
        let (data, res) = try await fetch(req)
        guard (200..<300).contains(res.statusCode) else { throw Self.error(data, res) }
        do {
            return try JSONDecoder().decode(DeviceMe.self, from: data)
        } catch {
            throw APIError.decoding("this address does not answer as a minbox server")
        }
    }

    // MARK: -

    private func performSignIn() async throws {
        struct ChallengeBody: Encodable { var fingerprint: String }
        struct Challenge: Decodable { var challenge: String }
        struct AuthBody: Encodable { var fingerprint: String; var challenge: String; var signature: String }
        let fp = key.fingerprint
        let (cd, cr) = try await post("/api/devices/auth/challenge", ChallengeBody(fingerprint: fp))
        if cr.statusCode == 401 || cr.statusCode == 404 { throw APIError.deviceNotPaired }
        guard (200..<300).contains(cr.statusCode) else { throw Self.error(cd, cr) }
        let ch = try JSONDecoder().decode(Challenge.self, from: cd)
        guard let bytes = Data(base64Encoded: ch.challenge) else { throw APIError.decoding("challenge is not base64") }
        let signature = try key.sign(bytes).base64EncodedString()
        let (ad, ar) = try await post("/api/devices/auth", AuthBody(fingerprint: fp, challenge: ch.challenge, signature: signature))
        if ar.statusCode == 401 || ar.statusCode == 403 { throw APIError.deviceNotPaired }
        guard (200..<300).contains(ar.statusCode) else { throw Self.error(ad, ar) }
    }

    private func post<B: Encodable>(_ path: String, _ body: B) async throws -> (Data, HTTPURLResponse) {
        var req = URLRequest(url: url(path))
        req.httpMethod = "POST"
        req.httpBody = try JSONEncoder().encode(body)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        return try await fetch(req)
    }

    private func fetch(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (d, r) = try await session.data(for: req)
            guard let http = r as? HTTPURLResponse else { throw APIError.transport("No HTTP answer") }
            return (d, http)
        } catch let e as APIError {
            throw e
        } catch {
            throw APIError.transport(error.localizedDescription)
        }
    }

    private func url(_ path: String) -> URL {
        var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        let base = c.path.hasSuffix("/") ? String(c.path.dropLast()) : c.path
        c.path = base + path
        return c.url!
    }

    private static func error(_ data: Data, _ res: HTTPURLResponse) -> APIError {
        let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
        if res.statusCode == 429 { return .http(status: 429, code: "", message: "Too many pairing requests are waiting. Accept or reject them first, or wait 10 minutes.") }
        return .http(status: res.statusCode, code: body?.code ?? "", message: body?.error ?? "")
    }
}
