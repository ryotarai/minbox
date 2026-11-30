import SwiftUI

// Pairing: the server does not know this device yet. It shows the code (and this key's fingerprint, to
// compare with what the browser lists) and waits for the person to accept it on a paired browser
// (Settings › Devices) or with `minbox pair accept <code>` in a terminal on the Mac.

struct PairingView: View {
    let model: PairingModel
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Text("On a browser already paired with \(model.serverLabel), open **Settings › Devices** and accept this code.")
                        .font(.body)
                        .foregroundStyle(MB.body)
                        .fixedSize(horizontal: false, vertical: true)

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Code")
                            .font(MBFont.listHead)
                            .foregroundStyle(MB.subtle)
                        Text(model.code.isEmpty ? "–––-–––" : model.code)
                            .font(.system(.largeTitle, design: .monospaced).weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(MB.fg)
                            .textSelection(.enabled)
                            .accessibilityLabel(model.code.isEmpty ? "Code not ready" : "Code " + model.code.map(String.init).joined(separator: " "))
                            .accessibilityIdentifier("pair-code")
                        Text("Key \(DeviceIdentity.shortFingerprint(model.fingerprint))")
                            .font(MBFont.mono)
                            .foregroundStyle(MB.subtle)
                            .textSelection(.enabled)
                            .accessibilityLabel("Key fingerprint \(model.fingerprint)")
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous).strokeBorder(MB.line2))

                    status

                    VStack(alignment: .leading, spacing: 6) {
                        Text("No paired browser?")
                            .font(MBFont.listHead)
                            .foregroundStyle(MB.subtle)
                        Text("In a terminal on the Mac that runs minbox:")
                            .font(.subheadline)
                            .foregroundStyle(MB.muted)
                        Text("minbox pair accept \(model.code.isEmpty ? "<code>" : model.code)")
                            .font(MBFont.mono)
                            .foregroundStyle(MB.body)
                            .textSelection(.enabled)
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    }
                }
                .padding(20)
                .frame(maxWidth: 560, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(MB.bg)
            .navigationTitle(UIDevice.current.userInterfaceIdiom == .pad ? "Pair this iPad" : "Pair this iPhone")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(action: onCancel) { Label("Cancel", systemImage: "xmark") }
                }
            }
        }
    }

    @ViewBuilder private var status: some View {
        switch model.status {
        case .starting:
            HStack(spacing: 10) { ProgressView(); Text("Asking \(model.serverLabel) for a code…").foregroundStyle(MB.muted) }
        case .waiting:
            HStack(spacing: 10) {
                ProgressView()
                Text("Waiting for you to accept it. The code works for 10 minutes.")
                    .font(.subheadline)
                    .foregroundStyle(MB.muted)
            }
            .accessibilityElement(children: .combine)
        case .accepted:
            Label("Paired", systemImage: "checkmark.circle.fill").foregroundStyle(MB.ok)
        case .rejected:
            retry("The code was rejected.")
        case .expired:
            retry("The code expired.")
        case .failed(let m):
            retry(m)
        }
    }

    private func retry(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(text, systemImage: "exclamationmark.triangle").foregroundStyle(MB.danger)
            Button("New code") { Task { await model.begin() } }
                .buttonStyle(PrimaryButtonStyle())
        }
    }
}
