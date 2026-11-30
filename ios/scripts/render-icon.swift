// Renders the app icon (Minbox/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png) from the
// shapes of web/public/favicon.svg (the minbox tray), full bleed: iOS rounds the corners itself.
// Run from ios/: swift scripts/render-icon.swift Minbox/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let s = CGFloat(size) / 64
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
// SVG coordinates: origin top left.
ctx.translateBy(x: 0, y: CGFloat(size))
ctx.scaleBy(x: s, y: -s)
func rgb(_ h: UInt32) -> CGColor {
    CGColor(red: CGFloat((h >> 16) & 255) / 255, green: CGFloat((h >> 8) & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: 1)
}
ctx.setFillColor(rgb(0x18181b))
ctx.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
ctx.setLineWidth(5)
ctx.setLineJoin(.round)
ctx.setStrokeColor(rgb(0xfafafa))
ctx.stroke(CGRect(x: 14, y: 22, width: 36, height: 24))
ctx.setStrokeColor(rgb(0xf59e0b))
ctx.addLines(between: [CGPoint(x: 14, y: 34), CGPoint(x: 25, y: 34), CGPoint(x: 28, y: 39), CGPoint(x: 36, y: 39), CGPoint(x: 39, y: 34), CGPoint(x: 50, y: 34)])
ctx.strokePath()
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
CGImageDestinationFinalize(dest)
