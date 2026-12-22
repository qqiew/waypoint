// Draws the Waypoint app icon. Usage: swift Support/make-icon.swift out.png [dark]
import AppKit

func hex(_ v: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: a)
}
let dark = CommandLine.arguments.count > 2 && CommandLine.arguments[2] == "dark"
let paper = hex(dark ? 0x23211E : 0xF6F4EF), edge = hex(dark ? 0x3A3732 : 0xE2DDD2)
let trail = hex(dark ? 0x6F695E : 0xCFC8BA), accent = hex(dark ? 0x86B8A4 : 0x2F5D50)

let size = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: size, height: size)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.clear.set()
NSRect(x: 0, y: 0, width: size, height: size).fill()

// body (y-up coordinates)
let body = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185)
paper.setFill(); shape.fill()
let rim = NSBezierPath(roundedRect: body.insetBy(dx: 0.5, dy: 0.5), xRadius: 184.5, yRadius: 184.5)
rim.lineWidth = 1; edge.setStroke(); rim.stroke()

// trail
let n1 = NSPoint(x: 330, y: 700), n2 = NSPoint(x: 560, y: 500), n3 = NSPoint(x: 660, y: 310)
let p = NSBezierPath()
p.move(to: n1)
p.curve(to: n2, controlPoint1: NSPoint(x: 470, y: 770), controlPoint2: NSPoint(x: 400, y: 560))
p.curve(to: n3, controlPoint1: NSPoint(x: 700, y: 440), controlPoint2: NSPoint(x: 520, y: 380))
p.lineWidth = 14; p.lineCapStyle = .round
p.setLineDash([2, 30], count: 2, phase: 0)
trail.setStroke(); p.stroke()

// nodes
func node(_ c: NSPoint, r: CGFloat, filled: Bool) {
    let o = NSBezierPath(ovalIn: NSRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
    if filled { accent.setFill(); o.fill() }
    else { paper.setFill(); o.fill(); o.lineWidth = 12; trail.setStroke(); o.stroke() }
}
node(n1, r: 26, filled: false)
node(n2, r: 26, filled: false)
node(n3, r: 34, filled: true)

// flag: pole + square flag beside the last node
let pole = NSBezierPath()
pole.move(to: NSPoint(x: 735, y: 310)); pole.line(to: NSPoint(x: 735, y: 450))
pole.lineWidth = 10; pole.lineCapStyle = .round; accent.setStroke(); pole.stroke()
accent.setFill()
NSBezierPath(rect: NSRect(x: 735, y: 392, width: 62, height: 58)).fill()

NSGraphicsContext.restoreGraphicsState()
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
