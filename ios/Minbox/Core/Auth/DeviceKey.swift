import CryptoKit
import Foundation
import Security

// This device's pairing key (docs/api-contract.md "Browser pairing"): an ECDSA P-256 key the server
// knows by its public key's fingerprint once the person accepts its pairing code. The app signs the
// server's sign-in challenges with it; nothing else proves who it is.
//
// On hardware the private key lives in the Secure Enclave (never extractable; the Keychain keeps only
// the enclave's wrapped handle). The simulator has no Secure Enclave: there a software key is kept in
// the Keychain instead (this device only, after first unlock).

protocol DeviceKey: Sendable {
    /// The public key as DER SubjectPublicKeyInfo (what POST /api/devices/pair takes, base64).
    var publicKeySPKI: Data { get }
    /// Whether the private key is held by the Secure Enclave.
    var isHardwareBacked: Bool { get }
    /// An ECDSA P-256 SHA-256 signature of `data`, IEEE P1363 (r || s, 64 bytes).
    func sign(_ data: Data) throws -> Data
}

extension DeviceKey {
    /// "SHA256:" + base64 (no padding) of SHA-256(SPKI) (internal/devices fingerprint, web lib/device.ts).
    var fingerprint: String { DeviceIdentity.fingerprint(spki: publicKeySPKI) }
}

enum DeviceIdentity {
    static func fingerprint(spki: Data) -> String {
        let digest = Data(SHA256.hash(data: spki))
        var b64 = digest.base64EncodedString()
        while b64.hasSuffix("=") { b64.removeLast() }
        return "SHA256:" + b64
    }

    /// A fingerprint shortened for reading aloud or comparing by eye: "SHA256:AbCd…WxYz".
    static func shortFingerprint(_ fp: String) -> String {
        let body = fp.hasPrefix("SHA256:") ? String(fp.dropFirst(7)) : fp
        guard body.count > 16 else { return fp }
        return "SHA256:" + body.prefix(8) + "…" + body.suffix(8)
    }
}

/// A key in the Secure Enclave.
struct SecureEnclaveDeviceKey: DeviceKey {
    let key: SecureEnclave.P256.Signing.PrivateKey
    var publicKeySPKI: Data { key.publicKey.derRepresentation }
    var isHardwareBacked: Bool { true }
    func sign(_ data: Data) throws -> Data { try key.signature(for: data).rawRepresentation }
}

/// A software key (the simulator, tests).
struct SoftwareDeviceKey: DeviceKey {
    let key: P256.Signing.PrivateKey
    var publicKeySPKI: Data { key.publicKey.derRepresentation }
    var isHardwareBacked: Bool { false }
    func sign(_ data: Data) throws -> Data { try key.signature(for: data).rawRepresentation }

    init(key: P256.Signing.PrivateKey = P256.Signing.PrivateKey()) { self.key = key }

    /// From the private scalar (32 bytes; how the test server hands its harness key to tests).
    init(rawPrivateKey: Data) throws { key = try P256.Signing.PrivateKey(rawRepresentation: rawPrivateKey) }
}

/// Keeps the device key in the Keychain (one per install; the same key pairs with every server).
struct DeviceKeyStore: Sendable {
    var service = "dev.minbox.ios.device-key"
    var account = "device"

    enum StoreError: Error { case keychain(OSStatus), corrupt }

    private enum Kind: UInt8 { case secureEnclave = 1, software = 2 }

    /// The stored key, or a new one (kept) when there is none.
    func loadOrCreate() throws -> DeviceKey {
        if let k = try load() { return k }
        let k = try create()
        try save(k)
        return k
    }

    func load() throws -> DeviceKey? {
        guard let blob = try read(), let tag = blob.first, let kind = Kind(rawValue: tag) else { return nil }
        let payload = blob.dropFirst()
        switch kind {
        case .secureEnclave:
            return SecureEnclaveDeviceKey(key: try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: payload))
        case .software:
            return SoftwareDeviceKey(key: try P256.Signing.PrivateKey(rawRepresentation: payload))
        }
    }

    /// Forgets the key: the next pairing makes a new one (every server must accept it again).
    func delete() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw StoreError.keychain(status) }
    }

    private func create() throws -> DeviceKey {
        if SecureEnclave.isAvailable {
            return SecureEnclaveDeviceKey(key: try SecureEnclave.P256.Signing.PrivateKey())
        }
        return SoftwareDeviceKey()
    }

    private func save(_ k: DeviceKey) throws {
        var blob = Data()
        if let se = k as? SecureEnclaveDeviceKey {
            blob.append(Kind.secureEnclave.rawValue)
            blob.append(se.key.dataRepresentation)
        } else if let sw = k as? SoftwareDeviceKey {
            blob.append(Kind.software.rawValue)
            blob.append(sw.key.rawRepresentation)
        } else {
            throw StoreError.corrupt
        }
        _ = SecItemDelete(baseQuery as CFDictionary)
        var add = baseQuery
        add[kSecValueData as String] = blob
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(add as CFDictionary, nil)
        guard status == errSecSuccess else { throw StoreError.keychain(status) }
    }

    private func read() throws -> Data? {
        var q = baseQuery
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw StoreError.keychain(status) }
        return out as? Data
    }

    private var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }
}
