import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// 写真から物を切り抜いて、背景が透けた PNG にする（ステッカーの元）。端末の中だけで動く。写真は外に出さない。
// 画面の部品（UIKit・Capacitor）は使わない（Mac でも試せるように。ios/widget-check/cutout.swift）。
// JS からの口は FanCutoutPlugin.swift。

enum FanCutoutError: Error {
    /// 画像として読めない
    case badImage
    /// 切り抜く物が見つからない
    case noSubject
    /// この端末では使えない（シミュレーター・部品の準備中など）
    case unavailable
}

@available(iOS 17.0, macOS 14.0, *)
enum FanCutout {
    /// 返す PNG の長辺
    static let maxSide = 768
    /// 読む写真の長辺。大きな写真をそのまま開かない（メモリ）。Vision は中で縮めて見るので、切り抜きの細かさはこれで足りる
    static let readSide = 2048

    struct Result {
        let png: Data
        let width: Int
        let height: Int
    }

    /// 切り抜く。point（0〜1、左上が原点。向きを直したあとの写真で）があれば、その場所にある物だけ。無ければ写っている主な物すべて
    static func cut(_ data: Data, point: CGPoint? = nil) throws -> Result {
        let image = try upright(data)
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        let request = VNGenerateForegroundInstanceMaskRequest()
        do { try handler.perform([request]) } catch { throw FanCutoutError.unavailable }
        guard let observation = request.results?.first, !observation.allInstances.isEmpty else { throw FanCutoutError.noSubject }

        var instances = observation.allInstances
        if let point {
            guard let label = instance(at: point, in: observation.instanceMask) else { throw FanCutoutError.noSubject }
            instances = IndexSet(integer: label)
        }
        let masked: CVPixelBuffer
        do {
            masked = try observation.generateMaskedImage(ofInstances: instances, from: handler, croppedToInstancesExtent: true)
        } catch {
            throw FanCutoutError.unavailable
        }
        guard let png = try trimmed(masked) else { throw FanCutoutError.noSubject }
        return png
    }

    /// 使えるか。真っ白な小さい絵で一度動かしてみる（使えない所では投げる。物が無いのは使える）
    static func probe() -> Bool {
        guard let context = CGContext(data: nil, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
        guard let image = context.makeImage() else { return false }
        do {
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([VNGenerateForegroundInstanceMaskRequest()])
            return true
        } catch {
            return false
        }
    }

    /// 向きを直して（EXIF の回転）、長辺 readSide までで読む
    static func upright(_ data: Data) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0 else { throw FanCutoutError.badImage }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: min(max(w, h), readSide),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              image.width > 0, image.height > 0 else { throw FanCutoutError.badImage }
        return image
    }

    /// 押した所の物の番号。背景（0）を押したときは、近く（長い辺の 4% まで）にある物を拾う。無ければ nil
    static func instance(at point: CGPoint, in mask: CVPixelBuffer) -> Int? {
        CVPixelBufferLockBaseAddress(mask, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(mask) else { return nil }
        let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), row = CVPixelBufferGetBytesPerRow(mask)
        guard w > 0, h > 0 else { return nil }
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        let cx = min(max(Int(point.x * CGFloat(w)), 0), w - 1), cy = min(max(Int(point.y * CGFloat(h)), 0), h - 1)
        let label = Int(bytes[cy * row + cx])
        if label > 0 { return label }
        let reach = max(1, Int(CGFloat(max(w, h)) * 0.04))
        var best: (d: Int, label: Int)?
        for y in max(0, cy - reach)...min(h - 1, cy + reach) {
            for x in max(0, cx - reach)...min(w - 1, cx + reach) {
                let l = Int(bytes[y * row + x])
                let d = (x - cx) * (x - cx) + (y - cy) * (y - cy)
                if l > 0, d <= reach * reach, d < (best?.d ?? .max) { best = (d, l) }
            }
        }
        return best?.label
    }

    /// 透けていない所ぎりぎりで切り、長辺 maxSide までに縮めた PNG。白いふちは付けない（ふちはアプリが付ける）
    static func trimmed(_ buffer: CVPixelBuffer) throws -> Result? {
        let ci = CIImage(cvPixelBuffer: buffer)
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        guard let full = CIContext(options: [.workingColorSpace: space]).createCGImage(ci, from: ci.extent, format: .RGBA8, colorSpace: space) else {
            throw FanCutoutError.unavailable
        }
        // 透けていない所の枠を探す（ふちのうっすら残った所は数えない）
        let w = full.width, h = full.height
        guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.draw(full, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let pixels = context.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
        var minX = w, minY = h, maxX = -1, maxY = -1
        for y in 0..<h {
            for x in 0..<w where pixels[(y * w + x) * 4 + 3] > 24 {
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
            }
        }
        guard maxX >= minX, maxY >= minY, let image = context.makeImage(),
              let crop = image.cropping(to: CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)) else { return nil }

        let scale = min(1, CGFloat(maxSide) / CGFloat(max(crop.width, crop.height)))
        let ow = max(1, Int((CGFloat(crop.width) * scale).rounded())), oh = max(1, Int((CGFloat(crop.height) * scale).rounded()))
        guard let out = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        out.interpolationQuality = .high
        out.draw(crop, in: CGRect(x: 0, y: 0, width: ow, height: oh))
        guard let small = out.makeImage() else { return nil }
        let png = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(png, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, small, nil)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return Result(png: png as Data, width: ow, height: oh)
    }
}
