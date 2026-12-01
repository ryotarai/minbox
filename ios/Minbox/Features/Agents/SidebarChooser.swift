import SwiftUI

// "Choose your sidebar" (web SidebarChooser.tsx): how the sidebar lists the tasks, picked from two presets
// (By status, compact; By agent, rich) and then customized (Group by, Density, Sort, Show, Agents across
// the top). Each choice shows a preview: the real list (AgentsList, AgentStrip) drawn with the demo's
// sample data, inert and hidden from VoiceOver. Picking a preset fills the controls; changing a control
// makes it Custom (a third card). "Use this layout" writes the sidebar's own keys (SidebarPrefs, the same
// the filter menu changes later); "Keep current" leaves them.
//
// Where it shows: the first launch, and the first launch of each new app version (once; the version last
// asked about is kept in UserDefaults); the filter menu's "Choose your sidebar…" any time.

enum SidebarChooserLogic {
    struct Preset: Identifiable {
        var id: String
        var label: String
        var desc: String
        var prefs: SidebarPrefs
    }

    static let presets: [Preset] = [
        Preset(id: "status", label: "By status, compact",
               desc: "One line per task, under Needs you, Working, Blocked and Done, plus anything unread.",
               prefs: SidebarPrefs(group: .status, density: .compact, filter: [.needs, .working, .waiting, .done, .unread], sort: .default, strip: true)),
        Preset(id: "agent", label: "By agent, rich",
               desc: "Each agent with its tasks beneath, two lines per task with what it is doing.",
               prefs: SidebarPrefs(group: .agent, density: .rich, filter: SidebarPrefs.defaultFilter, sort: .default, strip: true)),
    ]

    /// The preset these settings are, if any.
    static func preset(of p: SidebarPrefs) -> Preset? { presets.first { $0.prefs == p } }

    /// Custom's line: "By status, compact, 3 states shown."
    static func customDesc(_ p: SidebarPrefs) -> String {
        let g = p.group == .agent ? "By agent" : p.group == .status ? "By status" : "Ungrouped"
        return "\(g), \(p.density.rawValue), \(p.filter.count) \(p.filter.count == 1 ? "state" : "states") shown."
    }

    /// Whether to ask at this launch: never asked, or asked for another version ("*": never).
    static func due(_ d: UserDefaults, version: String, demo: Bool) -> Bool {
        if demo { return false }
        let seen = d.string(forKey: SidebarPrefs.Key.chooserSeen)
        return seen != "*" && seen != version
    }

    static func markSeen(_ d: UserDefaults = .standard, version: String = Bundle.main.appVersion) {
        if d.string(forKey: SidebarPrefs.Key.chooserSeen) != "*" { d.set(version, forKey: SidebarPrefs.Key.chooserSeen) }
    }
}

extension Bundle {
    /// The app's version ("1.2"), with its build ("1.2 (34)").
    var appVersion: String {
        let v = infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        let b = infoDictionary?["CFBundleVersion"] as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }
}

struct SidebarChooser: View {
    @Environment(Navigator.self) private var nav
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var draft = SidebarPrefs()
    @State private var current = SidebarPrefs()
    @State private var loaded = false
    /// The previews' own store and place: the demo's sample agents and tasks.
    @State private var sample = AppStore(service: DemoMinboxService(), serverLabel: "Sample")
    @State private var sampleNav = Navigator()

    var body: some View {
        let preset = SidebarChooserLogic.preset(of: draft)
        let cards: [SidebarChooserLogic.Preset] = preset != nil ? SidebarChooserLogic.presets
            : SidebarChooserLogic.presets + [.init(id: "custom", label: "Custom", desc: SidebarChooserLogic.customDesc(draft), prefs: draft)]
        let sel = preset?.id ?? "custom"
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Pick how the sidebar lists your tasks, or keep yours. The filter menu at the top of the sidebar changes it later.")
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                        .fixedSize(horizontal: false, vertical: true)
                    ScrollView(.horizontal) {
                        HStack(alignment: .top, spacing: 12) {
                            ForEach(cards) { c in
                                card(c, on: sel == c.id)
                                    .containerRelativeFrame(.horizontal, count: sizeClass == .regular ? 2 : 6, span: sizeClass == .regular ? 1 : 5, spacing: 12)
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .scrollTargetBehavior(.viewAligned)
                    .scrollIndicators(.hidden)
                    controls
                }
                .padding(16)
            }
            .background(MB.bg)
            .navigationTitle("Choose your sidebar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Keep current") { close() }
                        .accessibilityIdentifier("sbc-keep")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Use this layout") {
                        nav.sb = draft
                        close()
                    }
                    .disabled(draft == current)
                    .accessibilityIdentifier("sbc-apply")
                }
            }
        }
        .interactiveDismissDisabled(false)
        .onAppear {
            guard !loaded else { return }
            loaded = true
            draft = nav.sb
            current = nav.sb
        }
        .onDisappear { SidebarChooserLogic.markSeen() }
        .task { await sample.refreshAll() }
    }

    private func close() {
        SidebarChooserLogic.markSeen()
        nav.choosing = false
    }

    private func card(_ c: SidebarChooserLogic.Preset, on: Bool) -> some View {
        Button { draft = c.prefs } label: {
            VStack(alignment: .leading, spacing: 10) {
                preview(c.prefs)
                    .frame(height: 260)
                    .clipShape(RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous).strokeBorder(MB.line))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: on ? "largecircle.fill.circle" : "circle")
                        .foregroundStyle(on ? MB.accent : MB.faint)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.label).font(MBFont.rowTitle.weight(.semibold)).foregroundStyle(MB.fg)
                        Text(c.desc).font(MBFont.meta).foregroundStyle(MB.subtle).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(10)
            .background(on ? MB.rowCurrent : Color.clear, in: RoundedRectangle(cornerRadius: MB.radiusCard + 4, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(c.label)
        .accessibilityValue(c.desc)
        .accessibilityAddTraits(on ? [.isSelected] : [])
        .accessibilityIdentifier("sbc-card-\(c.id)")
    }

    /// The real list, drawn with the sample data.
    private func preview(_ p: SidebarPrefs) -> some View {
        List {
            if p.group != .agent && p.strip {
                AgentStrip(interactive: false)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            AgentsList(selected: nil, prefs: p)
        }
        .mbList()
        .scrollDisabled(true)
        .environment(sample)
        .environment(sampleNav)
    }

    // MARK: Customize

    private var controls: some View {
        VStack(alignment: .leading, spacing: 14) {
            field("Group by") {
                Picker("Group by", selection: $draft.group) {
                    ForEach(SbGroup.allCases) { g in Text(g.label).tag(g) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("sbc-group")
            }
            field("Density") {
                Picker("Density", selection: $draft.density) {
                    ForEach(SbDensity.allCases) { d in Text(d.label).tag(d) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("sbc-density")
            }
            field("Sort") {
                Picker("Sort", selection: $draft.sort) {
                    ForEach(TaskSort.allCases) { s in Text(s.label).tag(s) }
                }
                .pickerStyle(.menu)
                .tint(MB.fg2)
                .accessibilityIdentifier("sbc-sort")
            }
            field("Show") {
                FlowChips(items: SbState.allCases.map { s in (s.label, draft.filter.contains(s), { toggle(s) }) })
            }
            Toggle("Agents across the top", isOn: $draft.strip)
                .disabled(draft.group == .agent)
                .font(MBFont.rowSub)
                .tint(MB.accent)
                .accessibilityHint(draft.group == .agent ? "Grouped by agent, the list shows the agents" : "")
                .accessibilityIdentifier("sbc-strip")
        }
    }

    private func toggle(_ s: SbState) {
        if draft.filter.contains(s) { draft.filter.remove(s) } else { draft.filter.insert(s) }
    }

    private func field<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(MBFont.listHead).foregroundStyle(MB.subtle).accessibilityAddTraits(.isHeader)
            content()
        }
    }
}

/// Toggle chips that wrap onto more lines.
private struct FlowChips: View {
    let items: [(label: String, on: Bool, toggle: () -> Void)]

    var body: some View {
        FlowLayout(spacing: 6) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, it in
                Button(action: it.toggle) {
                    HStack(spacing: 4) {
                        if it.on { Image(systemName: "checkmark").font(.caption2.weight(.bold)) }
                        Text(it.label)
                    }
                    .font(MBFont.meta.weight(.medium))
                    .foregroundStyle(it.on ? MB.fg : MB.subtle)
                    .padding(.horizontal, 10)
                    .frame(minHeight: 32)
                    .background(it.on ? MB.rowCurrent : MB.chip, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(it.on ? .isSelected : [])
            }
        }
    }
}
