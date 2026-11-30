import Foundation

// GET /api/events (internal/server/hub.go serveSSE): `: connected`, then `data: {json}` events, a ping
// every 20 s. Events are invalidations (refetch what they name); there are no event ids and no replay,
// so every (re)connect is reported as `.connected` and the store refetches everything.
//
// Runs only while the app is in the foreground (the store cancels it in the background). Reconnects
// with exponential backoff (1 s doubling to 30 s, with jitter), reset by a connection that delivered
// something; a 401 signs in again with the device key first.

/// Server-sent events framing (the subset minbox writes): `data:` lines joined by newlines, dispatched
/// at a blank line; `:` comments; other fields ignored.
struct SSEParser {
    private var data: [String] = []

    enum Output: Equatable { case comment(String), data(String) }

    mutating func feed(_ rawLine: String) -> Output? {
        let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
        if line.isEmpty {
            defer { data.removeAll() }
            return data.isEmpty ? nil : .data(data.joined(separator: "\n"))
        }
        if line.hasPrefix(":") { return .comment(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)) }
        let (field, value) = Self.split(line)
        if field == "data" { data.append(value) }
        return nil
    }

    private static func split(_ line: String) -> (String, String) {
        guard let i = line.firstIndex(of: ":") else { return (line, "") }
        var v = line[line.index(after: i)...]
        if v.hasPrefix(" ") { v = v.dropFirst() }
        return (String(line[..<i]), String(v))
    }
}

/// Reconnect delays: 1, 2, 4 … 30 s, each with up to 20% jitter.
struct Backoff {
    var attempt = 0
    var base: TimeInterval = 1
    var cap: TimeInterval = 30

    mutating func next(jitter: Double = .random(in: 0...0.2)) -> TimeInterval {
        let d = min(cap, base * pow(2, Double(attempt)))
        attempt += 1
        return d * (1 + jitter)
    }

    mutating func reset() { attempt = 0 }
}

struct EventStream: Sendable {
    let client: APIClient

    func stream() -> AsyncStream<LiveEvent> {
        AsyncStream { continuation in
            let task = Task {
                var backoff = Backoff()
                while !Task.isCancelled {
                    let outcome = await connectOnce(continuation)
                    if Task.isCancelled { break }
                    switch outcome {
                    case .unpaired:
                        continuation.yield(.unpaired)
                        continuation.finish()
                        return
                    case .delivered:
                        backoff.reset()
                    case .failed:
                        break
                    }
                    let wait = backoff.next()
                    continuation.yield(.disconnected(retryIn: wait))
                    try? await Task.sleep(for: .seconds(wait))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private enum Outcome { case delivered, failed, unpaired }

    private func connectOnce(_ out: AsyncStream<LiveEvent>.Continuation) async -> Outcome {
        var delivered = false
        do {
            var (bytes, res) = try await open()
            if res.statusCode == 401 {
                try await client.auth.signIn(force: true)
                (bytes, res) = try await open()
                if res.statusCode == 401 { return .unpaired }
            }
            guard res.statusCode == 200 else { return .failed }
            var parser = SSEParser()
            var line = Data()
            for try await byte in bytes {
                if byte != UInt8(ascii: "\n") {
                    line.append(byte)
                    continue
                }
                let text = String(decoding: line, as: UTF8.self)
                line.removeAll(keepingCapacity: true)
                switch parser.feed(text) {
                case .comment(let c) where c == "connected":
                    delivered = true
                    out.yield(.connected)
                case .data(let json):
                    if !delivered {
                        delivered = true
                        out.yield(.connected)
                    }
                    if let ev = try? JSONDecoder().decode(ServerEvent.self, from: Data(json.utf8)), ev.type != "ping" {
                        out.yield(.event(ev))
                    }
                default:
                    break
                }
            }
            return delivered ? .delivered : .failed
        } catch APIError.deviceNotPaired {
            return .unpaired
        } catch {
            return delivered ? .delivered : .failed
        }
    }

    private func open() async throws -> (URLSession.AsyncBytes, HTTPURLResponse) {
        let (bytes, res) = try await client.session.bytes(for: client.eventsRequest())
        guard let http = res as? HTTPURLResponse else { throw APIError.transport("No HTTP answer") }
        return (bytes, http)
    }
}
