import SwiftUI
import UIKit

// minbox's colour roles (DESIGN.md; values from web/src/index.css, dark :root and light
// [data-theme=light]). Each role carries both appearances and follows the system's Light / Dark
// setting. Colour is reserved for state: blue working, amber needs you, coral blocked, green done,
// violet goal; everything else is the grey ink ladder. Amber is a *fill* (`accent`, always with
// `onAccent` text) or *ink* (`wait` / `waitInk`), never white on amber.

extension Color {
    /// A colour with a light and a dark value (sRGB hex).
    init(light: UInt32, dark: UInt32, lightAlpha: CGFloat = 1, darkAlpha: CGFloat = 1) {
        self.init(uiColor: UIColor { t in
            t.userInterfaceStyle == .dark ? UIColor(hex: dark, alpha: darkAlpha) : UIColor(hex: light, alpha: lightAlpha)
        })
    }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
    }
}

enum MB {
    // MARK: Neutral layers
    /// Night Desk: the app background behind everything.
    static let bg = Color(light: 0xF3F3F5, dark: 0x0B0B0D)
    /// Panel Graphite: panes, headers, the sidebar.
    static let surface = Color(light: 0xFFFFFF, dark: 0x111114)
    /// Lifted / overlay layers: sheets, menus.
    static let raised = Color(light: 0xF1F1F4, dark: 0x18181C)
    static let overlay = Color(light: 0xFFFFFF, dark: 0x1C1C21)
    /// Well: code blocks, command lines, text fields in requests.
    static let sunken = Color(light: 0xF5F5F7, dark: 0x0E0E11)
    /// Current Row: the only fill a list row gets (selected). Translucent so it reads on bg and surface.
    static let rowCurrent = Color(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.085, darkAlpha: 0.11)
    /// Row hover / pressed (lighter than current).
    static let rowHover = Color(light: 0x000000, dark: 0xFFFFFF, lightAlpha: 0.035, darkAlpha: 0.045)
    /// Chips and count badges.
    static let chip = Color(light: 0xECECF0, dark: 0x1F1F24)
    /// Hairline (pane edges), rule (control borders), strong rule (outlined buttons).
    static let line = Color(light: 0xE4E4E9, dark: 0x222227)
    static let line2 = Color(light: 0xDADAE0, dark: 0x2C2C32)
    static let lineStrong = Color(light: 0xC6C6CE, dark: 0x36363D)

    // MARK: Ink ladder (every step a person reads is at least 4.5:1 on bg, surface and a selected row)
    /// Titles and names.
    static let fg = Color(light: 0x17171A, dark: 0xEDEDF0)
    /// Message text.
    static let body = Color(light: 0x26262B, dark: 0xDCDCE0)
    /// Secondary labels.
    static let fg2 = Color(light: 0x3A3A42, dark: 0xC4C4CC)
    /// Descriptions.
    static let muted = Color(light: 0x4B4B55, dark: 0xB0B0BA)
    /// Metadata.
    static let subtle = Color(light: 0x565661, dark: 0x9E9EA8)
    /// Timestamps, placeholders, idle marks.
    static let faint = Color(light: 0x60606B, dark: 0x94949E)

    // MARK: Amber: what waits on the person
    /// Dispatch Amber: the one primary action's fill, the needs-you badge. Same in both themes.
    static let accent = Color(light: 0xF2B14A, dark: 0xF2B14A)
    /// Ember Ink: text on an accent fill (9.9:1). Never white on amber.
    static let onAccent = Color(light: 0x1A1204, dark: 0x1A1204)
    /// Needs-You Amber as ink and state (darkens in light theme to keep 5:1).
    static let wait = Color(light: 0xA35F00, dark: 0xF2B14A)
    /// Pale Amber Ink: the "Needs you" word, link-like actions on cards.
    static let waitInk = Color(light: 0x7A4600, dark: 0xFFE2AD)

    // MARK: The other state hues
    static let work = Color(light: 0x2563D6, dark: 0x82AEFC)
    static let onWork = Color(light: 0xFFFFFF, dark: 0x0B0B0D)
    static let ok = Color(light: 0x16824E, dark: 0x6FD6A0)
    static let danger = Color(light: 0xC2410C, dark: 0xFF9A80)
    static let dangerInk = Color(light: 0x8A2A07, dark: 0xFFD3C7)
    static let dangerStrong = Color(light: 0xC13A1E, dark: 0xE5664A)
    static let purple = Color(light: 0x7C4DDE, dark: 0xB79CFF)
    /// Go Green: the fill of "Allow / run" on commands.
    static let go = Color(light: 0x1F7A5A, dark: 0x2A8A66)

    // MARK: Shapes (DESIGN.md radii: 6 buttons and chips, 8 rows and blocks, 10 containers, 12 sheets)
    static let radiusButton: CGFloat = 6
    static let radiusRow: CGFloat = 8
    static let radiusCard: CGFloat = 10
    static let radiusSheet: CGFloat = 12
}

extension StateTone {
    /// The state's mark colour.
    var color: Color {
        switch self {
        case .needsYou: MB.wait
        case .working: MB.work
        case .blocked: MB.danger
        case .done: MB.ok
        case .goal: MB.purple
        case .idle: MB.faint
        }
    }

    /// The state's word colour (Needs you reads in the pale amber ink).
    var wordColor: Color { self == .needsYou ? MB.waitInk : color }
}
