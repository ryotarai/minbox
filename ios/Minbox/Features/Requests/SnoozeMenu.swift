import SwiftUI

/// A card's "Snooze" (beside Add note; web Snooze.tsx SnoozeButton): 30 minutes, 1 hour, 3 hours,
/// Tomorrow 9:00, Pick a time…. The request leaves the Actions and every count until then, and comes
/// back by itself.
struct SnoozeMenu: View {
    let request: AgentRequest
    @Environment(AppStore.self) private var store
    @State private var picking = false
    @State private var when = Date.now.addingTimeInterval(2 * 3600)

    var body: some View {
        Menu {
            ForEach(Snooze.choices(), id: \.label) { c in
                Button(c.label) { Task { await store.snooze(request, until: c.at) } }
            }
            Divider()
            Button("Pick a time…") {
                when = Date.now.addingTimeInterval(2 * 3600)
                picking = true
            }
        } label: {
            Text("Snooze")
        }
        .buttonStyle(LinkActionStyle(tone: MB.subtle))
        .accessibilityHint("Hides it until the time you pick")
        .accessibilityIdentifier("snooze")
        .sheet(isPresented: $picking) {
            NavigationStack {
                Form {
                    DatePicker("Back at", selection: $when, in: Date.now.addingTimeInterval(60)..., displayedComponents: [.date, .hourAndMinute])
                        .datePickerStyle(.graphical)
                }
                .navigationTitle("Snooze until")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { picking = false } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Snooze") {
                            picking = false
                            let at = when
                            Task { await store.snooze(request, until: at) }
                        }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }
}
