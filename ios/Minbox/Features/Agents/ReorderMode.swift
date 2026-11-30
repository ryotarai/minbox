import SwiftUI

/// Done, ending the Agents list's reorder mode (shown only in it).
struct ReorderDoneItem: ToolbarContent {
    @Environment(Navigator.self) private var nav

    var body: some ToolbarContent {
        if nav.reordering {
            ToolbarItem(placement: .confirmationAction) {
                Button { withAnimation(.snappy) { nav.reordering = false } } label: { Label("Done", systemImage: "checkmark") }
                    .accessibilityIdentifier("agents-reorder-done")
            }
        }
    }
}

extension View {
    /// The list's edit mode while the agents are being reordered (drag handles on the agent rows).
    func reorderMode(_ on: Bool) -> some View {
        environment(\.editMode, .constant(on ? .active : .inactive))
    }
}
