import Foundation
import Observation

// A one-click answer (a pick-one choice, Reject / Approve without a note), held 5 s before it goes, so
// Undo can take it back: the server has no undo (CatchupPane.tsx useHeldAnswer). The card shows the
// choice picked with "Sent · Undo"; after the hold it is sent (still shown picked, no more Undo). The
// card going away first (the person moved on, the app left the foreground) sends it at once, so it is
// never lost; a request that changed meanwhile refuses it (409) and the list says "This changed —
// refreshed".

@MainActor
@Observable
final class HeldAnswer {
    /// How long a one-click answer waits before it goes (web HOLD_MS).
    nonisolated static let holdDuration: Duration = .seconds(5)

    enum Phase: Equatable { case idle, holding, sending }

    private(set) var phase: Phase = .idle
    /// The choice held (or being sent).
    private(set) var label: String?
    /// When the hold ends (the bar under "Sent · Undo" draws what is left).
    private(set) var deadline: Date?

    @ObservationIgnored private let duration: Duration
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var send: ((String) async -> Void)?

    init(duration: Duration = HeldAnswer.holdDuration) {
        self.duration = duration
        HeldAnswerRegistry.shared.add(self)
    }

    var isHolding: Bool { phase == .holding }
    var isBusy: Bool { phase != .idle }

    /// Holds `label`; `send` runs when the hold ends (or at once on flush). One at a time.
    func hold(_ label: String, send: @escaping (String) async -> Void) {
        guard phase == .idle else { return }
        self.label = label
        self.send = send
        phase = .holding
        let seconds = Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
        deadline = Date().addingTimeInterval(seconds)
        timer = Task { [weak self, duration] in
            try? await Task.sleep(for: duration)
            guard !Task.isCancelled else { return }
            await self?.fire()
        }
    }

    /// Takes the held answer back (nothing was sent).
    func undo() {
        guard phase == .holding else { return }
        timer?.cancel()
        timer = nil
        reset()
    }

    /// Sends a held answer now (the card goes away, the app leaves the foreground).
    func flush() {
        guard phase == .holding else { return }
        timer?.cancel()
        timer = nil
        Task { await fire() }
    }

    /// The answer went or failed: the card stops showing it held.
    func reset() {
        phase = .idle
        label = nil
        deadline = nil
        send = nil
    }

    private func fire() async {
        guard phase == .holding, let label, let send else { return }
        phase = .sending
        deadline = nil
        await send(label)
    }
}

/// Every held answer, so leaving the foreground sends them all (the web's pagehide).
@MainActor
final class HeldAnswerRegistry {
    static let shared = HeldAnswerRegistry()
    private var items: [WeakHeld] = []

    private struct WeakHeld { weak var value: HeldAnswer? }

    func add(_ h: HeldAnswer) {
        items.removeAll { $0.value == nil }
        items.append(WeakHeld(value: h))
    }

    func flushAll() {
        for h in items.compactMap(\.value) { h.flush() }
    }
}
