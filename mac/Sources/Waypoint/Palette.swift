import SwiftUI
import AppKit

enum Palette {
    static func ns(_ v: UInt32, _ a: CGFloat = 1) -> NSColor {
        NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: a)
    }
    static let accent = Color(nsColor: ns(0x2F5D50))
    static let paperLight = ns(0xF6F4EF)
    static let paperDark = ns(0x161513)
    static let inkLight = Color(nsColor: ns(0x1C1B18))
    static let ruleLight = Color(nsColor: ns(0xE2DDD2))
    static let serifTitle = Font.system(size: 22, weight: .regular, design: .serif)
}

enum WebTheme: String {
    case light, dark
    var paper: NSColor { self == .dark ? Palette.paperDark : Palette.paperLight }
    /// nil restores the bundle's own (light) icon.
    var dockIcon: NSImage? { self == .dark ? Bundle.main.image(forResource: "AppIconDark") : nil }
    var appearance: NSAppearance? { NSAppearance(named: self == .dark ? .darkAqua : .aqua) }
}
