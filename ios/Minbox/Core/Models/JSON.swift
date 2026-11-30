import Foundation

// Lenient decoding. The server's JSON is documented by Go structs and TypeScript types, not a schema,
// and it grows with the web UI: every model decodes what it knows, tolerates missing keys and wrong
// types (a default instead of a failure), and ignores keys it does not know. A new web feature then
// needs new fields here, never a rework of what already decodes.

extension KeyedDecodingContainer {
    /// The value at key, or `fallback` when it is missing, null or of another type.
    func lenient<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }

    /// The value at key, or nil when it is missing, null or of another type.
    func lenient<T: Decodable>(_ key: Key) -> T? {
        (try? decodeIfPresent(T.self, forKey: key)) ?? nil
    }

    /// A time: an RFC 3339 string (Go's time.Time) or milliseconds since the epoch.
    func lenientDate(_ key: Key) -> Date? {
        if let s: String = lenient(key) { return MBDate.parse(s) }
        if let ms: Double = lenient(key) { return Date(timeIntervalSince1970: ms / 1000) }
        return nil
    }
}

/// JSON keys by name, for models that read a few keys of a larger object.
struct AnyKey: CodingKey, Hashable {
    var stringValue: String
    var intValue: Int? { nil }
    init(_ s: String) { stringValue = s }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

/// Any JSON value, for payloads a later phase reads (or that are passed through as they are).
enum JSONValue: Codable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }

    var string: String? {
        if case .string(let s) = self { return s }
        return nil
    }
}

/// Times as the server writes them (RFC 3339, with any number of fractional digits, or none).
enum MBDate {
    nonisolated(unsafe) private static let plain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    nonisolated(unsafe) private static let fractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let lock = NSLock()

    static func parse(_ s: String) -> Date? {
        guard !s.isEmpty else { return nil }
        lock.lock()
        defer { lock.unlock() }
        if let d = plain.date(from: s) { return d }
        // Go writes nanoseconds ("…:05.123456789+09:00"); the formatter reads milliseconds.
        if let dot = s.firstIndex(of: "."), let end = s[dot...].firstIndex(where: { !$0.isNumber && $0 != "." }) {
            let digits = s[s.index(after: dot)..<end]
            let ms = String(digits.prefix(3)).padding(toLength: 3, withPad: "0", startingAt: 0)
            let fixed = String(s[..<dot]) + "." + ms + String(s[end...])
            if let d = fractional.date(from: fixed) { return d }
        }
        return fractional.date(from: s)
    }

    static func format(_ d: Date) -> String {
        lock.lock()
        defer { lock.unlock() }
        return fractional.string(from: d)
    }
}

/// "now", "5m", "3h", "2d": how long ago, as the web's rows say it (data.ts ago()).
func ago(_ date: Date?, now: Date = .now) -> String {
    guard let date else { return "" }
    let s = max(0, now.timeIntervalSince(date))
    if s < 60 { return "now" }
    if s < 3600 { return "\(Int(s / 60))m" }
    if s < 86400 { return "\(Int(s / 3600))h" }
    return "\(Int(s / 86400))d"
}

/// The words of "ago" for VoiceOver ("5 minutes ago").
func agoSpoken(_ date: Date?, now: Date = .now) -> String {
    guard let date else { return "" }
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .full
    return f.localizedString(for: date, relativeTo: now)
}
