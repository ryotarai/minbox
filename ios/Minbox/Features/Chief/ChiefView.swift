import SwiftUI

// Chief (a later phase): minbox's own agent that watches the others. Phase 1 shows whether it runs and
// what waits on the person from it; its conversation comes with the stream view.

struct ChiefView: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        List {
            if let chief = store.chief {
                let count = store.needsYou().byAgent[chief.id] ?? .none
                Section {
                    LabeledContent("Status", value: chief.status.isEmpty ? "—" : chief.status.capitalized)
                    LabeledContent("Needs you") {
                        Text(count.total > 0 ? NeedsYouCount.words(count.total) : "Nothing")
                            .foregroundStyle(count.total > 0 ? MB.waitInk : MB.subtle)
                    }
                    .accessibilityLabel(count.title)
                }
                let requests = store.nowRequests().filter { $0.sessionId == chief.id }
                if !requests.isEmpty {
                    Section("Waiting on you") {
                        ForEach(requests, id: \.id) { RequestBlock(request: $0) }
                    }
                }
            } else {
                Section {
                    Text("Chief is not running. Start it from minbox in a browser.")
                        .foregroundStyle(MB.subtle)
                }
            }
            Section {
                PhaseNote(text: "Chief's conversation comes in a later phase.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(MB.bg)
        .navigationTitle("Chief")
    }
}
