import SwiftUI

// The shared pieces of every list and card, in native form: Dynamic Type text styles (no fixed point
// sizes), SF Symbols for marks (never text glyphs), whitespace between rows (no separators), a rounded
// `rowCurrent` tint on the selected row only (no side stripes), and amber only for what waits on the
// person.

// MARK: - Type roles (phone density: 15 pt rows, 13 pt second lines)

enum MBFont {
    /// A row's title (15 pt).
    static let rowTitle = Font.subheadline
    /// A row's second line (13 pt).
    static let rowSub = Font.footnote
    /// Times and small metadata (12 pt).
    static let meta = Font.caption
    /// A card's title (16 pt).
    static let cardTitle = Font.callout.weight(.semibold)
    /// A list head ("In progress"): 13 pt semibold.
    static let listHead = Font.footnote.weight(.semibold)
    /// Message text in a stream (15 pt; the web phone's 14 px body).
    static let body = Font.subheadline
    /// Code and commands.
    static let mono = Font.footnote.monospaced()
}

// MARK: - Status

extension TaskColumn {
    /// The row's mark: tone and SF Symbol.
    var mark: (symbol: String, tone: StateTone, label: String) {
        switch self {
        case .needs: ("questionmark.circle.fill", .needsYou, "Needs you")
        case .read: ("circle.inset.filled", .working, "Unread")
        case .work: ("circle.dotted", .working, "Working")
        case .wait: ("pause.circle", .blocked, "Blocked")
        case .later: ("arrow.down.to.line.circle", .idle, "Later")
        case .done: ("checkmark.circle", .done, "Done")
        }
    }
}

extension RequestKind {
    /// A request row's mark (question, command, action, approval).
    var symbol: String {
        switch self {
        case .question: "questionmark.circle.fill"
        case .command: "terminal"
        case .action: "hand.raised"
        case .approval: "checkmark.seal"
        }
    }

    /// The state word of a request row on Now (PhoneNow.tsx KIND_WORD).
    var nowWord: String {
        switch self {
        case .question: "Needs you"
        case .command: "Allow?"
        case .action: "To do"
        case .approval: "Approve?"
        }
    }
}

/// A small state mark: an SF Symbol in the state's colour, sized with the text it sits beside.
struct StatusMark: View {
    var symbol: String
    var tone: StateTone
    var body: some View {
        Image(systemName: symbol)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(tone.color)
            .frame(width: 18)
            .accessibilityHidden(true)
    }
}

/// The coloured state word on a row's second line ("Needs you", "Working", "Blocked", "Done").
struct StateWord: View {
    var label: String
    var tone: StateTone
    var body: some View {
        Text(label)
            .font(MBFont.rowSub.weight(.medium))
            .foregroundStyle(tone.wordColor)
            .lineLimit(1)
            .layoutPriority(1)
    }
}

/// A count pill: amber fill with Ember Ink for needs you, blue for unread, grey otherwise.
struct CountBadge: View {
    enum Style { case needsYou, unread, neutral }
    var count: Int
    var style: Style
    var body: some View {
        Text("\(count)")
            .font(.caption.weight(.semibold).monospacedDigit())
            .foregroundStyle(fg)
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 18)
            .background(bg, in: Capsule())
    }

    private var fg: Color {
        switch style {
        case .needsYou: MB.onAccent
        case .unread: MB.onWork
        case .neutral: MB.muted
        }
    }

    private var bg: Color {
        switch style {
        case .needsYou: MB.accent
        case .unread: MB.work
        case .neutral: MB.chip
        }
    }
}

// MARK: - Rows

/// The shared row's background: nothing, or the rounded current-row tint when selected.
struct RowBackground: View {
    var selected: Bool
    var body: some View {
        if selected {
            RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous)
                .fill(MB.rowCurrent)
                .padding(.horizontal, 8)
        } else {
            Color.clear
        }
    }
}

extension View {
    /// A borderless list row of the shared style: no separator, our background, phone-size insets.
    func mbRow(selected: Bool = false, leading: CGFloat = 16) -> some View {
        listRowSeparator(.hidden)
            .listRowBackground(RowBackground(selected: selected))
            .listRowInsets(EdgeInsets(top: 2, leading: leading, bottom: 2, trailing: 16))
    }

    /// A list of the shared style: plain, on the app background, no separators.
    func mbList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(MB.bg)
            .environment(\.defaultMinListRowHeight, 1)
    }
}

// MARK: - Buttons

/// The one primary action on a surface: Dispatch Amber fill, Ember Ink text.
struct PrimaryButtonStyle: ButtonStyle {
    var fullWidth = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(MB.onAccent)
            .padding(.horizontal, 16)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
            .background(MB.accent.opacity(configuration.isPressed ? 0.85 : 1), in: RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous))
            .opacity(enabled ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

/// A quiet button: surface fill, a rule border, secondary ink. `tone` danger draws Deny / Reject.
struct SecondaryButtonStyle: ButtonStyle {
    enum Tone { case neutral, danger }
    var tone: Tone = .neutral
    var fullWidth = false
    var on = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let ink = tone == .danger ? MB.danger : MB.fg2
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(on ? MB.work : ink)
            .padding(.horizontal, 16)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
            .background(
                RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous)
                    .fill(on ? MB.work.opacity(0.12) : (configuration.isPressed ? MB.rowHover : MB.surface))
            )
            .overlay(
                RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous)
                    .strokeBorder(on ? MB.work : (tone == .danger ? MB.danger.opacity(0.6) : MB.line2), lineWidth: 1)
            )
            .opacity(enabled ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

/// Link-like actions on cards (Add note, Skip, Why?, +N more, Undo): 13 pt semibold pale-amber text on
/// a 44 pt target.
struct LinkActionStyle: ButtonStyle {
    var tone: Color = MB.waitInk
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.footnote.weight(.semibold))
            .foregroundStyle(tone)
            .opacity(configuration.isPressed ? 0.6 : (enabled ? 1 : 0.45))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }
}

/// A question's answer: full width, at least 48 pt, a strong rule border; picked turns Working Blue
/// (border, 12% wash, ink). The recommended one is only tagged, never shown picked.
struct ChoiceButtonStyle: ButtonStyle {
    var picked: Bool
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(picked ? MB.work : MB.fg)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous)
                    .fill(picked ? MB.work.opacity(0.12) : (configuration.isPressed ? MB.rowHover : MB.surface))
            )
            .overlay(
                RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous)
                    .strokeBorder(picked ? MB.work : MB.lineStrong, lineWidth: 1)
            )
            .opacity(enabled || picked ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

// MARK: - Misc

/// A transient line at the bottom of the screen ("Answered: Lax"; "Sent to web-ui · View"), announced to
/// VoiceOver.
struct ToastView: View {
    var text: String
    var action: (label: String, run: () -> Void)?
    var body: some View {
        HStack(spacing: 12) {
            Text(text)
                .foregroundStyle(MB.fg)
            if let action {
                Button(action.label, action: action.run)
                    .foregroundStyle(MB.waitInk)
                    .frame(minHeight: 32)
                    .accessibilityIdentifier("toast-action")
            }
        }
            .font(.footnote.weight(.semibold))
            .padding(.horizontal, 14)
            .padding(.vertical, action == nil ? 10 : 4)
            .background(MB.overlay, in: Capsule())
            .overlay(Capsule().strokeBorder(MB.line2))
            .shadow(color: .black.opacity(0.25), radius: 16, y: 8)
            .accessibilityElement(children: .contain)
            .onAppear { AccessibilityNotification.Announcement(text).post() }
    }
}

/// A one-line note at the top of a list ("This changed — refreshed").
struct NoteBanner: View {
    var text: String
    var symbol = "arrow.clockwise"
    var body: some View {
        Label(text, systemImage: symbol)
            .font(.footnote.weight(.medium))
            .foregroundStyle(MB.waitInk)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onAppear { AccessibilityNotification.Announcement(text).post() }
    }
}
