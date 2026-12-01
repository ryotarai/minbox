import SwiftUI

// The app's own settings (a sheet): the server, the connection, this device's key, Settings › Chief
// (Run Chief, its audit log), Disconnect. The server's other settings (Settings › Devices, Hosts, Coding
// agents…) come in a later phase.

struct SettingsView: View {
    let model: AppModel
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDisconnect = false

    var body: some View {
        NavigationStack {
            List {
                Section("Server") {
                    LabeledContent("Address", value: store.serverLabel)
                    LabeledContent("Connection", value: connectionWord)
                }
                if let client = model.client {
                    Section {
                        LabeledContent("Key") {
                            Text(DeviceIdentity.shortFingerprint(client.auth.fingerprint)).font(MBFont.mono).textSelection(.enabled)
                        }
                        LabeledContent("Kept in", value: client.auth.key.isHardwareBacked ? "Secure Enclave" : "Keychain (software key)")
                    } header: {
                        Text("This device")
                    } footer: {
                        Text("A paired browser lists this device under Settings › Devices; revoking it there signs this app out.")
                    }
                }
                ChiefSettingsSection()
                Section {
                    Button("Disconnect", role: .destructive) { confirmDisconnect = true }
                } footer: {
                    Text("Forgets the server on this device. Connecting again needs no new pairing while the server still lists this device.")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button { dismiss() } label: { Label("Done", systemImage: "checkmark") }
                }
            }
            .confirmationDialog("Disconnect from \(store.serverLabel)?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) {
                    dismiss()
                    model.disconnect()
                }
            }
        }
    }

    private var connectionWord: String {
        switch store.connection {
        case .connecting: "Connecting…"
        case .live: "Live"
        case .reconnecting: "Reconnecting…"
        case .paused: "Paused"
        }
    }
}
