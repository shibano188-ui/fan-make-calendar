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
    case next, deadline, calendar, money, board
}

enum FanWidgetError: Error {
    case unavailable   // App Group が使えない（開発者サイトで登録していないビルドなど）
    case badData
    case badPhoto
}

struct FanWidgetStore {
    static let appGroup = "group.jp.llp.fanhive"
    /// 背景の写真の長辺。大のウィジェット（364pt×3倍）を切り出しても粗くならない大きさ
    static let photoSide = 1200

    let dir: URL

    init(dir: URL) { self.dir = dir }

    /// App Group が使えないときは nil
    static func shared() -> FanWidgetStore? {
        guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
        return FanWidgetStore(dir: root.appendingPathComponent("widget", isDirectory: true))
    }

    private var dataURL: URL { dir.appendingPathComponent("data.json") }
    private var doneURL: URL { dir.appendingPathComponent("done.json") }

    private func prepareDir() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // 端末の中だけに置く（iCloud のバックアップにも入れない。アプリを開けば作り直せる）
        var url = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    // MARK: 予定

    func readData() -> Data? { try? Data(contentsOf: dataURL) }

    /// データを書いた時刻（今月の目安が古くなっていないかを見る）
    func dataWritten() -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: dataURL.path))?[.modificationDate] as? Date
    }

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

    // MARK: 写真（背景）

    /// 全部に敷く共通の1枚。2026-12-20 から、種類ごとの写真（photo-<kind>.jpg）も持てる。自分だけの写真が無い種類は共通の1枚
    var photoURL: URL { dir.appendingPathComponent("photo.jpg") }
    func photoURL(_ kind: FanWidgetKind) -> URL { dir.appendingPathComponent("photo-\(kind.rawValue).jpg") }
    var hasPhoto: Bool { FileManager.default.fileExists(atPath: photoURL.path) || !photoKinds.isEmpty }
    /// 自分だけの写真がある種類
    var photoKinds: [FanWidgetKind] { FanWidgetKind.allCases.filter { FileManager.default.fileExists(atPath: photoURL($0).path) } }

    /// 届いた JPEG を確かめ、向きを直して長辺 1200px までにして保存する。枠に合わせて切るのはウィジェットの側。kind があればその種類だけの写真
    func writePhoto(_ data: Data, kind: FanWidgetKind? = nil) throws {
        let jpeg = try FanWidgetPhoto.normalize(data, maxSide: Self.photoSide)
        try prepareDir()
        try jpeg.write(to: kind.map(photoURL) ?? photoURL, options: .atomic)
        removeOldPhotos()
    }

    // MARK: ステッカーのボード（アプリが大きさごとに焼いた絵）

    /// ボードの絵の大きさ。中身はアプリ（Web）が焼くので、ここでは置き場所の名前だけ
    enum Board: String, CaseIterable {
        case S, M, L
        /// アプリが焼く大きさ（px）。確かめ用
        var pixels: (width: Int, height: Int) {
            switch self {
            case .S: return (480, 480)
            case .M: return (1014, 474)
            case .L: return (1014, 1062)
            }
        }
    }

    func boardURL(_ size: Board) -> URL { dir.appendingPathComponent("board-\(size.rawValue).jpg") }
    /// 3枚そろっているときだけ「ある」
    var hasBoard: Bool { Board.allCases.allSatisfy { FileManager.default.fileExists(atPath: boardURL($0).path) } }

    /// 3枚をまとめて入れ替える。1枚でも読めなければ何も書かずに投げる（前の3枚が残る）
    func writeBoard(_ images: [Board: Data]) throws {
        var checked: [Board: Data] = [:]
        for size in Board.allCases {
            guard let data = images[size] else { throw FanWidgetError.badPhoto }
            checked[size] = try FanWidgetPhoto.board(data)
        }
        try prepareDir()
        // 先に3枚とも別の名前で書き、書けてから名前を替える（途中で止まっても半端な組にしない）
        var temps: [Board: URL] = [:]
        defer { for url in temps.values { try? FileManager.default.removeItem(at: url) } }
        for size in Board.allCases {
            let temp = dir.appendingPathComponent("board-\(size.rawValue).new.jpg")
            try checked[size]!.write(to: temp, options: .atomic)
            temps[size] = temp
        }
        for size in Board.allCases {
            guard rename(temps[size]!.path, boardURL(size).path) == 0 else { throw CocoaError(.fileWriteUnknown) }
            temps[size] = nil
        }
    }

    func clearBoard() {
        for size in Board.allCases { try? FileManager.default.removeItem(at: boardURL(size)) }
    }

    /// kind が無ければ全部外す
    func clearPhoto(kind: FanWidgetKind? = nil) {
        if let kind { try? FileManager.default.removeItem(at: photoURL(kind)); return }
        try? FileManager.default.removeItem(at: photoURL)
        for k in FanWidgetKind.allCases { try? FileManager.default.removeItem(at: photoURL(k)) }
        removeOldPhotos()
    }

    /// 前の版（だんだん見える写真）が置いた画像
    private func removeOldPhotos() {
        for name in ["photo-600.jpg"] + [8, 12, 16, 24, 32, 48].map({ "photo-\($0).png" }) {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        }
    }
}

enum FanWidgetPhoto {
    /// 途中で切れた JPEG・画像でない物は投げる。向きを直し、長辺を maxSide までに縮めた JPEG を返す
    static func normalize(_ data: Data, maxSide: Int) throws -> Data {
        // 途中で切れた JPEG は、ImageIO だと下が灰色のまま「読めた」ことになる。終わりの印（FF D9）で見分ける
        if data.starts(with: [0xff, 0xd8]), data.suffix(1024).range(of: Data([0xff, 0xd9])) == nil { throw FanWidgetError.badPhoto }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete,
              let side = longSide(source), side > 0 else { throw FanWidgetError.badPhoto }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(side, maxSide),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              image.width > 0, image.height > 0 else { throw FanWidgetError.badPhoto }
        let out = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { throw FanWidgetError.badPhoto }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw FanWidgetError.badPhoto }
        return out as Data
    }

    /// ボードの絵。アプリが枠の大きさで焼いた JPEG なので、読めるかだけ確かめてそのまま持つ（縮め直すと絵が甘くなる）。
    /// 長辺が 1200px を超えるときだけ縮める（ウィジェットのメモリ対策）
    static func board(_ data: Data) throws -> Data {
        guard data.starts(with: [0xff, 0xd8]) else { throw FanWidgetError.badPhoto }
        if data.suffix(1024).range(of: Data([0xff, 0xd9])) == nil { throw FanWidgetError.badPhoto }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete,
              let side = longSide(source), side > 0,
              // 一度読んでみる（頭だけ正しい壊れた物を弾く）
              CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                                              kCGImageSourceThumbnailMaxPixelSize: 64] as CFDictionary) != nil
        else { throw FanWidgetError.badPhoto }
        return side > FanWidgetStore.photoSide ? try normalize(data, maxSide: FanWidgetStore.photoSide) : data
    }

    /// JS から来た base64。頭に `data:image/jpeg;base64,` が付いていても読む
    static func decodeBase64(_ text: String) -> Data? {
        var body = Substring(text)
        if body.hasPrefix("data:"), let comma = body.firstIndex(of: ",") { body = body[body.index(after: comma)...] }
        guard let data = Data(base64Encoded: String(body), options: .ignoreUnknownCharacters), !data.isEmpty else { return nil }
        return data
    }

    /// 枠（ピクセル）を中央で切って埋めるのに足りる大きさに縮めて読む。ウィジェットはメモリが少ないので、元の大きさでは開かない
    static func load(_ url: URL, fill: CGSize) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0, fill.width > 0, fill.height > 0 else { return nil }
        let scale = min(1, max(fill.width / CGFloat(w), fill.height / CGFloat(h)))
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(1, Int((CGFloat(max(w, h)) * scale).rounded(.up))),
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    private static func longSide(_ source: CGImageSource) -> Int? {
        guard let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int else { return nil }
        return max(w, h)
    }
}
