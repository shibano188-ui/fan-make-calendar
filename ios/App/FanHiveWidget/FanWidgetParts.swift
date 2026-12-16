import SwiftUI
import WidgetKit

// 3つのウィジェットで使う部品。寸法は iPhone の大きい画面（小 170×170・中 364×170・大 364×382）のときの値で書き、
// 小さい画面では k を掛けて全体を同じ割合で縮める。

private struct ScaleKey: EnvironmentKey { static let defaultValue: CGFloat = 1 }
extension EnvironmentValues {
    var k: CGFloat {
        get { self[ScaleKey.self] }
        set { self[ScaleKey.self] = newValue }
    }
}

/// 見本の大きさに対する割合を決めて、中身に渡す
struct Scaled<Content: View>: View {
    let base: CGSize
    @ViewBuilder let content: () -> Content
    var body: some View {
        GeometryReader { geo in
            content()
                .environment(\.k, min(geo.size.width / base.width, geo.size.height / base.height))
                .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
        }
    }
}

enum Ink {
    private static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
    }
    private static func rgb(_ v: UInt32) -> UIColor {
        UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }
    static let paper = pair(0xffffff, 0x1c1c1e)
    static let ink = pair(0x111111, 0xffffff)
    static let sub = pair(0x77767d, 0xa5a4ac)
    static let line = pair(0xe6e5ea, 0x38373d)
    /// 締切だけ
    static let red = pair(0xe5352b, 0xff6a5f)
    /// 今日の丸と「あとN件」だけ
    static let yellow = pair(0xfbbf00, 0xfbbf00)
    static let onYellow = pair(0x111111, 0x111111)
}

/// Outfit の数字。行の高さは字の大きさ×line（書体の元の高さは 1.26 倍）。
/// 縦に並ぶ列と秒読みは桁の幅をそろえる（even）。そろえた字は「00」が触れ合うので、字の間を詰めない
struct Num: View {
    @Environment(\.k) private var k
    let text: Text
    let size: CGFloat
    var heavy = true
    var even = false
    var tracking: CGFloat = -0.02
    var line: CGFloat = 1

    init(_ text: String, _ size: CGFloat, heavy: Bool = true, even: Bool = false, tracking: CGFloat = -0.02, line: CGFloat = 1) {
        self.init(Text(verbatim: text), size, heavy: heavy, even: even, tracking: tracking, line: line)
    }
    init(_ text: Text, _ size: CGFloat, heavy: Bool = true, even: Bool = false, tracking: CGFloat = -0.02, line: CGFloat = 1) {
        self.text = text; self.size = size; self.heavy = heavy; self.even = even; self.tracking = tracking; self.line = line
    }

    var body: some View {
        let font = Font.custom(heavy ? "Outfit-ExtraBold" : "Outfit-Bold", fixedSize: size * k)
        text
            .font(even ? font.monospacedDigit() : font)
            .tracking(size * k * (even ? (heavy ? 0.02 : 0) : tracking))
            .lineLimit(1)
            .padding(.vertical, size * k * (line - 1.26) / 2)
    }
}

/// 日本語（端末の書体の太字）
struct Jp: View {
    @Environment(\.k) private var k
    let text: String
    let size: CGFloat
    var weight: Font.Weight = .bold
    init(_ text: String, _ size: CGFloat, _ weight: Font.Weight = .bold) { self.text = text; self.size = size; self.weight = weight }
    var body: some View {
        Text(verbatim: text).font(.system(size: size * k, weight: weight)).lineLimit(1)
    }
}

/// 予定の名前。入り切らないときは「…」を付けず、そのまま切り落とす。
/// 隠した Text（lineLimit あり）で大きさを決め、その上に全文を重ねて、はみ出した所を切る
struct Name: View {
    @Environment(\.k) private var k
    let text: String
    let size: CGFloat
    var weight: Font.Weight = .bold
    var lines = 1
    init(_ text: String, _ size: CGFloat, _ weight: Font.Weight = .bold, lines: Int = 1) {
        self.text = text; self.size = size; self.weight = weight; self.lines = lines
    }

    private var label: some View {
        Text(verbatim: text).font(.system(size: size * k, weight: weight)).lineSpacing(1.5 * k)
    }

    var body: some View {
        if lines == 1 {
            label.lineLimit(1).hidden()
                .overlay(alignment: .leading) { label.lineLimit(1).fixedSize() }
                .clipped()
        } else {
            label.lineLimit(lines).frame(maxWidth: .infinity, alignment: .leading).hidden()
                .overlay(alignment: .topLeading) { label.fixedSize(horizontal: false, vertical: true) }
                .clipped()
        }
    }
}

/// 「名前 発売」。名前が長いときも、後ろの言葉は残す
struct NameAndKind: View {
    @Environment(\.k) private var k
    let item: PlanItem
    let size: CGFloat
    var weight: Font.Weight = .bold
    var body: some View {
        HStack(spacing: size * 0.3 * k) {
            Name(item.title, size, weight)
            if let word = item.kind.word { Jp(word, size, weight).fixedSize() }
        }
    }
}

/// いちばん大きい字
enum Big {
    case days(Int)
    case word(String)
    case clock(String)
    case countdown(ClosedRange<Date>)
    case count(Int)
}

struct BigText: View {
    @Environment(\.k) private var k
    let big: Big
    /// 1〜2桁の数字の大きさ
    let size: CGFloat
    /// 「12/20」「21:00」のように長い物の大きさ
    let long: CGFloat
    let unit: CGFloat
    var tracking: CGFloat = -0.02
    var line: CGFloat = 1

    var body: some View {
        switch big {
        case .days(let n): number(n, "日")
        case .count(let n): number(n, "件")
        case .word(let s): Jp(s, long * 0.75, .heavy)
        case .clock(let s): Num(s, long, line: line).minimumScaleFactor(0.7)
        case .countdown(let range):
            Num(Text(timerInterval: range, countsDown: true, showsHours: false), long, even: true, line: line)
                .multilineTextAlignment(.leading)
        }
    }

    private func number(_ n: Int, _ word: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 2 * k) {
            Num(String(n), n >= 100 ? min(size, 52) : size, tracking: tracking, line: line)
            Jp(word, unit)
        }
    }
}

/// 締切は赤、ほかは補助の色。色を抜いた表示では、赤の代わりにアクセントの組に入れる
struct KindLabel: View {
    let text: String
    let size: CGFloat
    let red: Bool
    init(_ text: String, _ size: CGFloat, red: Bool) { self.text = text; self.size = size; self.red = red }
    var body: some View {
        Jp(text, size).foregroundStyle(red ? Ink.red : Ink.sub).widgetAccentable(red)
    }
}

struct Rule: View {
    var body: some View { Rectangle().fill(Ink.line).frame(height: 1) }
}

/// 下の1行（線＋中身）
struct Foot<Content: View>: View {
    @Environment(\.k) private var k
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8 * k) {
            Rule()
            HStack(alignment: .firstTextBaseline, spacing: 7 * k) { content() }
        }
    }
}

struct EmptyNote: View {
    @Environment(\.k) private var k
    let text: String
    static let hint = "♡ した予定が\nここに並びます"
    static let hintLine = "♡ した予定がここに並びます"
    static let noDeadline = "これからの締切は\nありません"
    var body: some View {
        Text(verbatim: text)
            .font(.system(size: 13 * k, weight: .bold))
            .lineSpacing(3 * k)
            .multilineTextAlignment(.center)
            .foregroundStyle(Ink.sub)
            .padding(12 * k)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: 写真

/// 先に作ってある画像を読むだけ（ここでは縮小しない）
struct WidgetPhoto {
    enum Source {
        case store(FanWidgetStore)
        case sample
    }
    let source: Source

    func image(grid: Int?) -> UIImage? {
        switch source {
        case .store(let store):
            return UIImage(contentsOfFile: store.photoURL(grid: grid).path)
        case .sample:
            let name = grid == nil ? ("sample-600", "jpg") : ("sample-16", "png")
            return Bundle.main.path(forResource: name.0, ofType: name.1).flatMap(UIImage.init(contentsOfFile:))
        }
    }

    /// 写真がまだ無いときの四角。作品の色の明るさを、決まった並びで少しずつ変える
    static func mosaic(color: String?) -> UIImage? {
        let hex = (color ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "# "))
        let value = hex.count == 6 ? UInt32(hex, radix: 16) ?? 0xfbbf00 : 0xfbbf00
        let base = [Double(value >> 16 & 255), Double(value >> 8 & 255), Double(value & 255)]
        var seed: UInt32 = 20261216
        var pixels: [UInt8] = []
        for _ in 0..<64 {
            seed = seed &* 1664525 &+ 1013904223
            let light = 0.78 + 0.30 * Double(seed >> 16) / 65535
            pixels += base.map { UInt8(min(255, $0 * light)) } + [255]
        }
        return FanWidgetPhoto.image(rgba: pixels, side: 8).map { UIImage(cgImage: $0) }
    }
}

extension Image {
    /// 色を抜いた表示（iOS 18〜）でも、写真は元の色のまま出す
    @ViewBuilder func keepColor() -> some View {
        if #available(iOS 18.0, *) { widgetAccentedRenderingMode(.fullColor) } else { self }
    }
}

struct PhotoFill: View {
    let image: UIImage
    var pixelated = false
    var body: some View {
        // resizable は Image のうちに付ける（keepColor のあとは Image ではなくなる）
        Color.clear.overlay {
            Image(uiImage: image)
                .resizable()
                .interpolation(pixelated ? .none : .high)
                .keepColor()
                .aspectRatio(contentMode: .fill)
        }
        .clipped()
        .accessibilityHidden(true)
    }
}

/// 写真の上の白い字を読めるようにする、下だけの暗がり。
/// 色を抜いた表示では図形の黒が白に変わって字が読めなくなるので、画像で持って元の色のまま出す
struct PhotoShade: View {
    private static let image: UIImage = {
        let size = CGSize(width: 1, height: 64)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            for y in 0..<64 {
                UIColor(white: 0, alpha: 0.62 * CGFloat(y) / 63).setFill()
                context.fill(CGRect(x: 0, y: y, width: 1, height: 1))
            }
        }
    }()
    var body: some View {
        GeometryReader { geo in
            Image(uiImage: Self.image).resizable().keepColor()
                .frame(width: geo.size.width, height: geo.size.height * 0.6)
                .frame(maxHeight: .infinity, alignment: .bottom)
        }
        .accessibilityHidden(true)
    }
}

/// 全面の写真に、大きい字と1行（A・B の小）
struct PhotoCard<Content: View>: View {
    @Environment(\.k) private var k
    let image: UIImage
    var pixelated = false
    var shade = true
    @ViewBuilder let content: () -> Content
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            PhotoFill(image: image, pixelated: pixelated)
            if shade { PhotoShade() }
            VStack(alignment: .leading, spacing: 5 * k) { content() }
                .foregroundStyle(.white)
                .padding(EdgeInsets(top: 0, leading: 16 * k, bottom: 14 * k, trailing: 12 * k))
        }
    }
}

/// 左に正方形の写真、右に中身（中サイズ）。写真が無ければ中身だけ
struct PhotoSplit<Content: View>: View {
    @Environment(\.k) private var k
    let image: UIImage?
    var pixelated = false
    @ViewBuilder let content: () -> Content
    var body: some View {
        HStack(spacing: 0) {
            if let image {
                PhotoFill(image: image, pixelated: pixelated).aspectRatio(1, contentMode: .fit)
            }
            VStack(alignment: .leading, spacing: 0) { content() }
                .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 14 * k, trailing: 16 * k))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}
