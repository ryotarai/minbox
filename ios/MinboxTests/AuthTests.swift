import CryptoKit
import XCTest
@testable import minbox

/// The device key's wire formats must match the server's (internal/devices: fingerprint, Verify) and the
/// web's (lib/device.ts). The vectors were made with Node's crypto, independently of CryptoKit.
final class AuthTests: XCTestCase {
    /// The private scalar 0x01…0x20.
    private let raw = Data((1...32).map { UInt8($0) })
    private let spkiB64 = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEUVw9brnjlrkE0/7Kf1T9zQzB6Ze/N13KUVrQpsO0A19FNr46UPMY+/mlR1kCoiFQK+8NV+CMU7LMClbxfZ+TVA=="

    func testPublicKeyIsSPKIDER() throws {
        let key = try SoftwareDeviceKey(rawPrivateKey: raw)
        XCTAssertEqual(key.publicKeySPKI.base64EncodedString(), spkiB64)
    }

    func testFingerprintIsSHA256OfSPKIWithoutPadding() throws {
        let key = try SoftwareDeviceKey(rawPrivateKey: raw)
        XCTAssertEqual(key.fingerprint, "SHA256:8dWUSbcnFl3nMr8oMzgSK5liimFZGP7cZ9h4//z0fac")
        XCTAssertFalse(key.fingerprint.hasSuffix("="))
    }

    func testSignatureIsP1363AndVerifies() throws {
        let key = try SoftwareDeviceKey(rawPrivateKey: raw)
        let challenge = Data((0..<32).map { _ in UInt8.random(in: 0...255) })
        let sig = try key.sign(challenge)
        // IEEE P1363: r || s, 32 bytes each (not DER, which starts with 0x30 and is ~70 bytes).
        XCTAssertEqual(sig.count, 64)
        let pub = try P256.Signing.PublicKey(derRepresentation: key.publicKeySPKI)
        XCTAssertTrue(pub.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: sig), for: challenge))
        // Signed over the challenge bytes themselves (SHA-256 inside ECDSA), not over its base64.
        XCTAssertFalse(pub.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: sig), for: Data(challenge.base64EncodedString().utf8)))
    }

    func testNodeP1363SignatureVerifiesWithTheSameKey() throws {
        // node: crypto.sign('sha256', challenge, {key, dsaEncoding: 'ieee-p1363'}), as web/e2e/fixtures.ts signs.
        let challenge = Data(base64Encoded: "bWluYm94LWNoYWxsZW5nZS0wMTIzNDU2Nzg5YWJjZGVm")!
        let sig = Data(base64Encoded: "SHSX2Hn494u1a1eKg3M8QeZ3do2h+diaItUefDysNQ9yAw2aTQA18w5Zw75QHIJ5O218wwqeE7yKJUd9SWLntA==")!
        let pub = try P256.Signing.PublicKey(derRepresentation: Data(base64Encoded: spkiB64)!)
        XCTAssertTrue(pub.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: sig), for: challenge))
    }

    func testShortFingerprint() {
        XCTAssertEqual(DeviceIdentity.shortFingerprint("SHA256:8dWUSbcnFl3nMr8oMzgSK5liimFZGP7cZ9h4//z0fac"), "SHA256:8dWUSbcn…4//z0fac")
    }

    func testKeychainStoreKeepsOneKey() throws {
        let store = DeviceKeyStore(service: "dev.minbox.ios.tests.\(UUID().uuidString)")
        defer { try? store.delete() }
        let a = try store.loadOrCreate()
        let b = try store.loadOrCreate()
        XCTAssertEqual(a.fingerprint, b.fingerprint)
        try store.delete()
        XCTAssertNil(try store.load())
    }

    func testServerAddressNormalizing() throws {
        XCTAssertEqual(try ServerConfig.normalize("mac.tail1234.ts.net:3125").absoluteString, "https://mac.tail1234.ts.net:3125")
        XCTAssertEqual(try ServerConfig.normalize(" https://mac.tail1234.ts.net:3125/#v=agent ").absoluteString, "https://mac.tail1234.ts.net:3125")
        XCTAssertEqual(try ServerConfig.normalize("localhost:9000").absoluteString, "http://localhost:9000")
        XCTAssertEqual(try ServerConfig.normalize("http://127.0.0.1:9000/").absoluteString, "http://127.0.0.1:9000")
        XCTAssertEqual(try ServerConfig.normalize("192.168.1.20:9000").absoluteString, "http://192.168.1.20:9000")
        XCTAssertThrowsError(try ServerConfig.normalize("http://mac.tail1234.ts.net")) { XCTAssertEqual($0 as? ServerConfig.Problem, .insecure) }
        XCTAssertThrowsError(try ServerConfig.normalize("")) { XCTAssertEqual($0 as? ServerConfig.Problem, .empty) }
        XCTAssertThrowsError(try ServerConfig.normalize("ftp://x")) { XCTAssertEqual($0 as? ServerConfig.Problem, .invalid) }
    }
}
