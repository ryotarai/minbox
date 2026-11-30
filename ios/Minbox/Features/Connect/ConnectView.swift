import SwiftUI

// First run (or after Disconnect): the server's address. minbox runs on the person's Mac; the phone
// reaches it over Tailscale (`minbox start --tailscale` serves https on the MagicDNS name), a simulator
// on the same Mac at http://localhost:<port>.

struct ConnectView: View {
    @Bindable var model: AppModel
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://mac.tailnet.ts.net:3125", text: $model.serverText)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .focused($focused)
                        .onSubmit { connect() }
                        .accessibilityLabel("Server address")
                        .accessibilityIdentifier("server-url")
                } header: {
                    Text("Server")
                } footer: {
                    Text("The address of minbox on your Mac. Over Tailscale it is the https address `minbox start --tailscale` prints; in the simulator, http://localhost and the port minbox listens on.")
                }
                if let error = model.connectError {
                    Section {
                        Label(error, systemImage: "exclamationmark.triangle")
                            .font(.subheadline)
                            .foregroundStyle(MB.danger)
                    }
                }
                Section {
                    Button(action: connect) {
                        HStack(spacing: 8) {
                            if model.connecting { ProgressView().tint(MB.onAccent) }
                            Text(model.connecting ? "Connecting…" : "Connect")
                        }
                    }
                    .buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    .disabled(model.connecting || model.serverText.trimmed.isEmpty)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .accessibilityIdentifier("connect")
                } footer: {
                    Text("This device makes its own key and asks to pair; you accept it once on a browser that is already paired.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(MB.bg)
            .navigationTitle("Connect to minbox")
        }
        .onAppear { if model.serverText.isEmpty { focused = true } }
    }

    private func connect() {
        focused = false
        Task { await model.connect() }
    }
}
