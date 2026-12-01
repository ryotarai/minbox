import SwiftUI

// Chief at hand from anywhere on a wide window (web/src/v3/ChiefFloat.tsx, BottomBar.tsx; the web's
// desktop and tablet, 700 px and wider; a phone and an unfolded Duo in portrait have the sidebar's Chief
// row instead): a slim bar across the bottom of the window, under the sidebar and the content, with at
// its right end Chief's most recent open tasks as chips, Ask Chief and Chief's page; and a panel floating
// above the bar's right end with Chief's conversation (one task's, from its chip; else its whole stream)
// and its reply box. The panel is the stream's and the task page's own conversation (StreamScreen /
// TaskScreen in their panel mode), so it reads, answers and sends as they do. Minimize folds it back to
// the bar, expand opens Chief's page at that task, close lets it go. Neither the items nor the panel show
// while Chief's own page (its stream or one of its tasks) is the view; the bar stays. A task of Chief's
// opened from anywhere while the panel is at hand shows in it (Navigator.chiefTaskHandler), the page
// staying where it is.

extension View {
    /// The bottom bar and Chief's panel over the regular shell (where Navigator.chiefBar).
    func chiefFloat() -> some View { modifier(ChiefFloatHost()) }

    /// A split view column's room for the bottom bar at its bottom (the sidebar, the detail, the inspector).
    func chiefBarRoom() -> some View { modifier(ChiefBarRoom()) }
}

struct ChiefBarRoom: ViewModifier {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            if nav.chiefBar && store.chiefId != nil { Color.clear.frame(height: ChiefBar.height) }
        }
    }
}

struct ChiefFloatHost: ViewModifier {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    func body(content: Content) -> some View {
        let id = store.chiefId
        let atHand = nav.chiefBar && id != nil
        let onChief = id.map { onChiefPage($0) } ?? false
        // Over the split view, not around it: the split view keeps its frame (wrapped in a stack, a column
        // change made the split view drop its inspector, the file viewer's pane); each column keeps the
        // bar's room at its bottom instead (chiefBarRoom), so a reply box never sits under the bar.
        content
            .overlay(alignment: .bottom) {
                if atHand, let id { ChiefBar(chiefId: id, hidden: onChief) }
            }
            .overlay(alignment: .bottomTrailing) {
                if atHand, !onChief, nav.chiefPanel.open, let id {
                    GeometryReader { geo in
                        let h = geo.size.height - ChiefBar.height
                        ChiefPanel(chiefId: id)
                            .frame(width: min(420, geo.size.width - 24), height: min(h * 0.7, h - 16))
                            .padding(.trailing, 12)
                            .padding(.bottom, ChiefBar.height + 8)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    }
                    .transition(.opacity.combined(with: .offset(y: 12)))
                }
            }
            .animation(.snappy(duration: 0.2), value: nav.chiefPanel)
            .onChange(of: atHand && !onChief, initial: true) { _, on in
                nav.chiefTaskHandler = on ? { [store, nav] task in
                    guard store.isChiefTask(task) else { return false }
                    nav.chiefPanel = ChiefPanelState(open: true, task: task)
                    return true
                } : nil
            }
    }

    /// Chief's own page is the view: its stream, or one of its tasks on the page.
    private func onChiefPage(_ id: String) -> Bool {
        switch nav.selection {
        case .route(.agent(let s)): s == id
        case .route(.task(let t)): store.isChiefTask(t)
        default: false
        }
    }
}

/// The bottom bar: Chief's chips, Ask Chief and its page at the right end (BottomBar.tsx end).
struct ChiefBar: View {
    let chiefId: String
    /// Chief's own page is the view: its items hide, the bar stays.
    var hidden = false
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    /// Chips on the bar: Chief's most recently active open tasks.
    static let chips = 3
    /// The bar's height (a finger-sized row; the web's is 30 px, for a pointer).
    static let height: CGFloat = 44

    var body: some View {
        HStack(spacing: 4) {
            Spacer(minLength: 0)
            if !hidden {
                ForEach(chips, id: \.id) { t in chip(t) }
                ask
                Button { nav.open(.agent(chiefId)) } label: {
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(MB.fg2)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Chief’s page")
                .accessibilityHint("Its stream and every task")
                .accessibilityIdentifier("chief-float-history")
            }
        }
        .padding(.horizontal, 8)
        .frame(height: Self.height)
        .frame(maxWidth: .infinity)
        .background(MB.surface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(MB.line).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Bottom bar")
        .accessibilityIdentifier("bottom-bar")
    }

    /// A chip's title, at most 30 characters (the web's 220 px chip): a short one keeps its own width.
    static func short(_ s: String) -> String {
        s.count > 30 ? String(s.prefix(29)).trimmingCharacters(in: .whitespaces) + "…" : s
    }

    private var chips: [BoardTask] {
        var list = Array(store.chiefOpenTasks().prefix(Self.chips))
        // The panel's task stays on the bar even when others have been active since.
        if let t = nav.chiefPanel.task, let picked = store.task(t), !list.contains(where: { $0.id == t }) {
            if list.count >= Self.chips { list[Self.chips - 1] = picked } else { list.append(picked) }
        }
        return list
    }

    private func chip(_ t: BoardTask) -> some View {
        let on = nav.chiefPanel.open && nav.chiefPanel.task == t.id
        let waits = (store.needsYou().byTask[t.id]?.total ?? 0) > 0 || !t.unreadIds.isEmpty || t.status == .needsYou
        return Button {
            nav.chiefPanel = on ? ChiefPanelState(open: false, task: t.id) : ChiefPanelState(open: true, task: t.id)
        } label: {
            HStack(spacing: 6) {
                Text(Self.short(t.title)).lineLimit(1).fixedSize()
                if waits { Circle().fill(MB.accent).frame(width: 7, height: 7).accessibilityHidden(true) }
            }
            .font(.footnote)
            .foregroundStyle(on ? MB.fg : MB.fg2)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(on ? MB.chip : .clear, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(t.title + (waits ? ", waits on you" : ""))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("chief-float-chip")
    }

    private var ask: some View {
        let on = nav.chiefPanel.open && nav.chiefPanel.task == nil
        return Button {
            nav.chiefPanel = on ? ChiefPanelState(open: false, task: nil) : ChiefPanelState(open: true, task: nil)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "sparkles").font(.caption.weight(.semibold))
                Text("Ask Chief")
                if store.chiefWaits {
                    Circle().fill(MB.accent).frame(width: 7, height: 7).accessibilityHidden(true)
                }
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(MB.fg)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(on ? MB.chip : .clear, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .fixedSize()
        .accessibilityLabel("Ask Chief" + (store.chiefWaits ? ", waits on you" : ""))
        .accessibilityHint("Its whole conversation, in a panel")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("chief-float-ask")
    }
}

/// The panel floating above the bar's right end: its header ("Chief ›" back to the whole stream, the
/// title, Minimize, Open in Chief's page, Close) and the conversation with its reply box.
struct ChiefPanel: View {
    let chiefId: String
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    /// The person has turned to it (a tap in it): only then does it mark messages read
    /// (READ_ON_ENGAGE). It sits open beside whatever they do, so being shown is not reading.
    @State private var engaged = false

    var body: some View {
        let task = nav.chiefPanel.task
        let title = task.flatMap { store.task($0)?.title } ?? "Chief"
        VStack(spacing: 0) {
            HStack(spacing: 2) {
                if task != nil {
                    Button { nav.chiefPanel = ChiefPanelState(open: true, task: nil) } label: {
                        HStack(spacing: 3) {
                            Text("Chief")
                            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(MB.faint)
                        }
                        .font(.footnote)
                        .foregroundStyle(MB.fg2)
                        .padding(.horizontal, 6)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("All of Chief: its whole conversation")
                    .accessibilityIdentifier("chief-float-all")
                }
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(MB.fg)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, task == nil ? 8 : 0)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("chief-float-title")
                headButton("minus", "Minimize", "chief-float-min") {
                    nav.chiefPanel.open = false
                }
                headButton("arrow.up.left.and.arrow.down.right", "Open in Chief’s page", "chief-float-expand") {
                    let t = nav.chiefPanel.task
                    nav.chiefPanel.open = false
                    nav.open(t.map { .task($0) } ?? .agent(chiefId), inPanel: false)
                }
                headButton("xmark", "Close", "chief-float-close") {
                    nav.chiefPanel = ChiefPanelState()
                }
            }
            .padding(.horizontal, 6)
            .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
            Group {
                if let task {
                    TaskScreen(taskId: task, panel: true, engaged: engaged).id(task)
                } else {
                    StreamScreen(sessionId: chiefId, panel: true, engaged: engaged)
                }
            }
            .frame(maxHeight: .infinity)
        }
        .background(MB.bg)
        .clipShape(RoundedRectangle(cornerRadius: MB.radiusSheet, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MB.radiusSheet, style: .continuous).strokeBorder(MB.line2))
        .shadow(color: .black.opacity(0.5), radius: 20, y: 16)
        .simultaneousGesture(TapGesture().onEnded { if !engaged { engaged = true } })
        .onChange(of: nav.chiefPanel.task) { _, _ in engaged = false }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Chief: \(title)")
        .accessibilityIdentifier("chief-float-panel")
    }

    private func headButton(_ symbol: String, _ label: String, _ id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(MB.fg2)
                .frame(width: 40, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}
