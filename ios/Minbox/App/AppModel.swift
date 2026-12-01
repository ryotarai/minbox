import Foundation
import Observation
import UIKit

// The app's top-level state: which server, whether this device is paired with it, and the store of the
// signed-in server. Connect → (pair, when the server does not know this device) → ready.
//
// A saved server opens straight into the app (offline too: the store reconnects by itself); only a
// server that says it does not know this device sends the app back to pairing.

@MainActor
@Observable
final class AppModel {
    enum Phase {
        case launching
        case connect
        case pairing(PairingModel)
        case ready(AppStore)
    }

    private(set) var phase: Phase = .launching
    /// The address field's text on the connect screen.
    var serverText = ""
    /// Why the last connect failed.
    var connectError: String?
    private(set) var connecting = false

    @ObservationIgnored let options: LaunchOptions
    @ObservationIgnored private let keyStore = DeviceKeyStore()
    @ObservationIgnored private var key: DeviceKey?
    @ObservationIgnored private(set) var client: APIClient?

    init(options: LaunchOptions = .current) {
        self.options = options
    }

    var store: AppStore? {
        if case .ready(let s) = phase { return s }
        return nil
    }

    /// Where the app starts.
    func boot() {
        if options.resetState {
            ServerConfig.saved = nil
            try? keyStore.delete()
            HTTPCookieStorage.shared.removeCookies(since: .distantPast)
        }
        if options.demo {
            let store = AppStore(service: DemoMinboxService(chief: options.chief), serverLabel: "Demo")
            phase = .ready(store)
            store.start()
            return
        }
        if let url = options.serverURL {
            serverText = url.absoluteString
            phase = .connect
            Task { await connect() }
            return
        }
        if let url = ServerConfig.saved, let key = try? keyStore.load() {
            serverText = url.absoluteString
            open(url: url, key: key)
            return
        }
        serverText = ServerConfig.saved?.absoluteString ?? ""
        phase = .connect
    }

    /// Connects to the typed server: reachable and a minbox; signs in when this device is paired with
    /// it, else asks to pair.
    func connect() async {
        connectError = nil
        let url: URL
        do {
            url = try ServerConfig.normalize(serverText)
        } catch {
            connectError = error.localizedDescription
            return
        }
        connecting = true
        defer { connecting = false }
        do {
            let key = try deviceKey()
            let client = APIClient(baseURL: url, key: key)
            _ = try await client.auth.me()
            do {
                try await client.auth.signIn()
                ServerConfig.saved = url
                serverText = url.absoluteString
                self.client = client
                ready(client: client)
            } catch APIError.deviceNotPaired {
                ServerConfig.saved = url
                self.client = client
                await startPairing()
            }
        } catch {
            connectError = Self.describe(error, url: url)
        }
    }

    /// Asks the server to pair this device and shows the code.
    func startPairing() async {
        guard let client else { phase = .connect; return }
        let model = PairingModel(client: client, deviceName: Self.deviceName) { [weak self] in
            guard let self, let client = self.client else { return }
            self.ready(client: client)
        }
        phase = .pairing(model)
        await model.begin()
    }

    /// Back to the connect screen (the key is kept; the server and its cookie are forgotten).
    func disconnect() {
        store?.stop()
        if let pairing = currentPairing { pairing.cancel() }
        ServerConfig.saved = nil
        HTTPCookieStorage.shared.removeCookies(since: .distantPast)
        client = nil
        phase = .connect
    }

    /// The app moved between foreground and background.
    func scene(active: Bool) {
        if !active { HeldAnswerRegistry.shared.flushAll() }
        guard let store else { return }
        if active { store.start() } else { store.stop() }
    }

    // MARK: -

    private var currentPairing: PairingModel? {
        if case .pairing(let p) = phase { return p }
        return nil
    }

    private func open(url: URL, key: DeviceKey) {
        let client = APIClient(baseURL: url, key: key)
        self.client = client
        ready(client: client)
    }

    private func ready(client: APIClient) {
        let store = AppStore(service: LiveMinboxService(client: client), serverLabel: ServerConfig.label(client.baseURL))
        store.onUnpaired = { [weak self, weak store] in
            store?.stop()
            Task { await self?.startPairing() }
        }
        phase = .ready(store)
        store.start()
    }

    private func deviceKey() throws -> DeviceKey {
        if let key { return key }
        let k = try keyStore.loadOrCreate()
        key = k
        return k
    }

    /// The name the person sees in Settings › Devices.
    static var deviceName: String {
        "minbox app on \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone")"
    }

    static func describe(_ error: Error, url: URL) -> String {
        switch error {
        case APIError.transport(let m):
            return "Could not reach \(ServerConfig.label(url)). Check that minbox is running and, over Tailscale, that Tailscale is on. (\(m))"
        case APIError.decoding:
            return "\(ServerConfig.label(url)) answered, but not as a minbox server."
        case APIError.http(let status, _, let m) where status == 403:
            return m.isEmpty ? "The server refused this device (403). With --tailscale-user-login, sign in to Tailscale as that user." : m
        default:
            return error.localizedDescription
        }
    }
}

/// The pairing screen's state: the code to accept, polled until accepted, rejected or expired.
@MainActor
@Observable
final class PairingModel {
    enum Status: Equatable { case starting, waiting, accepted, rejected, expired, failed(String) }

    private(set) var status: Status = .starting
    private(set) var code = ""
    private(set) var fingerprint: String
    let serverLabel: String

    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let deviceName: String
    @ObservationIgnored private let onPaired: @MainActor () -> Void
    @ObservationIgnored private var poll: Task<Void, Never>?
    @ObservationIgnored var interval: Duration = .seconds(2)

    init(client: APIClient, deviceName: String, onPaired: @escaping @MainActor () -> Void) {
        self.client = client
        self.deviceName = deviceName
        self.onPaired = onPaired
        fingerprint = client.auth.fingerprint
        serverLabel = ServerConfig.label(client.baseURL)
    }

    /// Asks for a code (a new one after an expiry or a rejection) and waits for the person.
    func begin() async {
        poll?.cancel()
        status = .starting
        do {
            let start = try await client.auth.startPairing(name: deviceName)
            code = start.code
            if !start.fingerprint.isEmpty { fingerprint = start.fingerprint }
            status = .waiting
            poll = Task { [weak self] in await self?.waitForAnswer(requestId: start.requestId) }
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    func cancel() {
        poll?.cancel()
        poll = nil
    }

    private func waitForAnswer(requestId: String) async {
        while !Task.isCancelled {
            try? await Task.sleep(for: interval)
            guard !Task.isCancelled else { return }
            do {
                switch try await client.auth.pairStatus(requestId) {
                case .pending:
                    continue
                case .accepted:
                    try await client.auth.signIn(force: true)
                    status = .accepted
                    onPaired()
                    return
                case .rejected:
                    status = .rejected
                    return
                case .expired:
                    status = .expired
                    return
                }
            } catch {
                // A network blip: keep waiting (the request lives 10 minutes).
                continue
            }
        }
    }
}
