import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// 本体とウィジェットの受け渡し。App Group の中のファイルだけを使う。
// 本体（iOS 15〜）と拡張（iOS 17〜）の両方のターゲットに入っているので、ここでは古い OS で使える物だけを使う。
//
// UserDefaults(suiteName:) を使わないのは、App Group が無いときも黙って動いたふりをするため。
// ファイルなら、使えないとき（containerURL が nil）に「使えない」と分かる。

enum FanWidgetKind: String, CaseIterable {
    case next, focus, deadline
}

enum FanWidgetError: Error {
    case unavailable   // App Group が使えない（開発者サイトで登録していないビルドなど）
    case badData
    case badPhoto
}

struct FanWidgetStore {
    static let appGroup = "group.jp.llp.fanhive"
    /// 写真の粗さ（1辺のマスの数）
    static let grids = [8, 12, 16, 24, 32, 48]
    static let photoSize = 600

    let dir: URL

    init(dir: URL) { self.dir = dir }

    /// App Group が使えないときは nil
    static func shared() -> FanWidgetStore? {
        guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
        return FanWidgetStore(dir: root.appendingPathComponent("widget", isDirectory: true))
    }

    private var dataURL: URL { dir.appendingPathComponent("data.json") }
    private var doneURL: URL { dir.appendingPathComponent("done.json") }
    /// grid が nil なら元の写真（600px）
    func photoURL(grid: Int?) -> URL {
        dir.appendingPathComponent(grid.map { "photo-\($0).png" } ?? "photo-\(Self.photoSize).jpg")
    }

    private func prepareDir() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // 写真は端末の中だけに置く（iCloud のバックアップにも入れない）
        var url = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    // MARK: 予定

    func readData() -> Data? { try? Data(contentsOf: dataURL) }

    func writeData(_ json: String) throws {
        guard let data = json.data(using: .utf8),
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { throw FanWidgetError.badData }
        try prepareDir()
        try data.write(to: dataURL, options: .atomic)
    }

    // MARK: 済

    func readDone() -> [String] {
        guard let data = try? Data(contentsOf: doneURL) else { return [] }
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }

    func toggleDone(_ id: String) throws {
        var done = readDone()
        if let i = done.firstIndex(of: id) { done.remove(at: i) } else { done.append(id) }
        try prepareDir()
        // 終わった予定の id が溜まり続けないように、新しい 200 件だけ覚える
        try JSONEncoder().encode(Array(done.suffix(200))).write(to: doneURL, options: .atomic)
    }

    // MARK: 写真

    var hasPhoto: Bool { FileManager.default.fileExists(atPath: photoURL(grid: nil).path) }

    /// 600px と、粗い小さい画像を全部ここで作る。ウィジェットの中（メモリ約30MB）では縮小しない
    func writePhoto(_ data: Data) throws {
        let source = try FanWidgetPhoto.square(from: data)
        guard let full = FanWidgetPhoto.encode(try FanWidgetPhoto.resize(source, to: Self.photoSize), as: .jpeg) else { throw FanWidgetError.badPhoto }
        let pixels = try FanWidgetPhoto.pixels(of: source)
        let small: [(Int, Data)] = try Self.grids.map { grid in
            guard let image = FanWidgetPhoto.average(pixels, side: source.width, grid: grid),
                  let png = FanWidgetPhoto.encode(image, as: .png) else { throw FanWidgetError.badPhoto }
            return (grid, png)
        }
        try prepareDir()
        for (grid, png) in small { try png.write(to: photoURL(grid: grid), options: .atomic) }
        try full.write(to: photoURL(grid: nil), options: .atomic)
    }

    func clearPhoto() {
        for grid in [nil] + Self.grids.map(Optional.some) {
            try? FileManager.default.removeItem(at: photoURL(grid: grid))
        }
    }
}

enum FanWidgetPhoto {
    private static let space = CGColorSpace(name: CGColorSpace.sRGB)!
    private static let info = CGImageAlphaInfo.noneSkipLast.rawValue

    /// 読み込んで、向きを直して、真ん中の正方形にする。画像でなければ投げる
    static func square(from data: Data) throws -> CGImage {
        // 1024 より大きい写真が来ても、ここで 1024 までに抑える（向きもここで直る）
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1024,
        ]
        // 途中で切れた JPEG は、ImageIO だと下が灰色のまま「読めた」ことになる。終わりの印（FF D9）で見分ける
        if data.starts(with: [0xff, 0xd8]), data.suffix(1024).range(of: Data([0xff, 0xd9])) == nil { throw FanWidgetError.badPhoto }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete,
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw FanWidgetError.badPhoto }
        let side = min(image.width, image.height)
        guard side > 0 else { throw FanWidgetError.badPhoto }
        if image.width == image.height { return image }
        let rect = CGRect(x: (image.width - side) / 2, y: (image.height - side) / 2, width: side, height: side)
        guard let cropped = image.cropping(to: rect) else { throw FanWidgetError.badPhoto }
        return cropped
    }

    static func resize(_ image: CGImage, to side: Int) throws -> CGImage {
        guard let context = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info) else { throw FanWidgetError.badPhoto }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let out = context.makeImage() else { throw FanWidgetError.badPhoto }
        return out
    }

    static func pixels(of image: CGImage) throws -> [UInt8] {
        let side = image.width
        var buffer = [UInt8](repeating: 0, count: side * side * 4)
        let ok = buffer.withUnsafeMutableBytes { raw -> Bool in
            guard let context = CGContext(data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: space, bitmapInfo: info) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard ok else { throw FanWidgetError.badPhoto }
        return buffer
    }

    /// 面積の平均で grid×grid に縮める。割り切れないふちの画素は、重なった分だけ数える
    static func average(_ pixels: [UInt8], side: Int, grid: Int) -> CGImage? {
        let step = Double(side) / Double(grid)
        // i 番目のマスにかかる画素と、その重み
        let spans: [[(Int, Double)]] = (0..<grid).map { i in
            let from = Double(i) * step, to = Double(i + 1) * step
            return (Int(from)..<min(side, Int(to.rounded(.up)))).compactMap { p in
                let w = min(to, Double(p + 1)) - max(from, Double(p))
                return w > 0 ? (p, w) : nil
            }
        }
        var out = [UInt8](repeating: 255, count: grid * grid * 4)
        for y in 0..<grid {
            for x in 0..<grid {
                var r = 0.0, g = 0.0, b = 0.0, total = 0.0
                for (py, wy) in spans[y] {
                    for (px, wx) in spans[x] {
                        let i = (py * side + px) * 4, w = wx * wy
                        r += Double(pixels[i]) * w
                        g += Double(pixels[i + 1]) * w
                        b += Double(pixels[i + 2]) * w
                        total += w
                    }
                }
                guard total > 0 else { continue }
                let o = (y * grid + x) * 4
                out[o] = UInt8((r / total).rounded())
                out[o + 1] = UInt8((g / total).rounded())
                out[o + 2] = UInt8((b / total).rounded())
            }
        }
        return image(rgba: out, side: grid)
    }

    static func image(rgba: [UInt8], side: Int) -> CGImage? {
        guard let provider = CGDataProvider(data: Data(rgba) as CFData) else { return nil }
        return CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4, space: space,
                       bitmapInfo: CGBitmapInfo(rawValue: info), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    static func encode(_ image: CGImage, as type: UTType) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}
