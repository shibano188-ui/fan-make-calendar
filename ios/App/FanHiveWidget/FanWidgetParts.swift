import SwiftUI
import WidgetKit

// 4つのウィジェットで使う部品。寸法は iPhone の大きい画面（小 170×170・中 364×170・大 364×382）のときの値で書き、
// 小さい画面では k を掛けて全体を同じ割合で縮める。

private struct ScaleKey: EnvironmentKey { static let defaultValue: CGFloat = 1 }
private struct OnPhotoKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    var k: CGFloat {
        get { self[ScaleKey.self] }
        set { self[ScaleKey.self] = newValue }
    }
    /// 写真の上に描いている（字は白、線は白の薄い色）
    var onPhoto: Bool {
        get { self[OnPhotoKey.self] }
        set { self[OnPhotoKey.self] = newValue }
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
    fileprivate static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
    }
    fileprivate static func rgb(_ v: UInt32) -> UIColor {
        UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }
    static let paper = pair(0xffffff, 0x1c1c1e)
    static let ink = InkStyle(light: 0x111111, dark: 0xffffff, photo: .white)
    static let sub = InkStyle(light: 0x77767d, dark: 0xa5a4ac, photo: .white.opacity(0.82))
    static let line = InkStyle(light: 0xe6e5ea, dark: 0x38373d, photo: .white.opacity(0.4))
    /// 締切だけ
    static let red = InkStyle(light: 0xe5352b, dark: 0xff6a5f, photo: Color(rgb(0xff7b70)))
    /// 今日の丸と「あとN件」だけ
    static let yellow = pair(0xfbbf00, 0xfbbf00)
    static let onYellow = InkStyle(light: 0x111111, dark: 0x111111, photo: Color(rgb(0x111111)))
}

/// 明るい・暗い表示と、写真の上（onPhoto）で色を変える
struct InkStyle: ShapeStyle {
    let light: UInt32, dark: UInt32
    let photo: Color
    func resolve(in environment: EnvironmentValues) -> Color {
        if environment.onPhoto { return photo }
        return Color(Ink.rgb(environment.colorScheme == .dark ? dark : light))
    }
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

/// 細い線。縦にするときは vertical
struct Rule: View {
    var vertical = false
    var body: some View {
        let line = Rectangle().fill(Ink.line)
        if vertical { line.frame(width: 1) } else { line.frame(height: 1) }
    }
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
    static let noPlan = "これからの予定は\nありません"
    static let noMoney = "値段のある予定は\nありません"
    /// 今月の目安を、アプリがまだ渡していない（長く開いていない）
    static let stale = "アプリを開くと\n出ます"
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

// MARK: 写真（背景）

extension Image {
    /// 色を抜いた表示（iOS 18〜）でも、写真は元の色のまま出す
    @ViewBuilder func keepColor() -> some View {
        if #available(iOS 18.0, *) { widgetAccentedRenderingMode(.fullColor) } else { self }
    }
}

/// 写真を敷いた1枚。写真は枠に合わせて中央で切り、その上に暗がり、いちばん上に中身（白い字）。
/// 背景（containerBackground）ではなく中身に置く（StandBy・色を抜いた表示では背景が外されるため）
struct PhotoBackdrop<Content: View>: View {
    @Environment(\.displayScale) private var scale
    let url: URL
    /// 暗がりの濃さ。上の端と下の端（0〜1）
    let shade: (top: CGFloat, bottom: CGFloat)
    @ViewBuilder let content: () -> Content

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let image = FanWidgetPhoto.load(url, fill: CGSize(width: geo.size.width * scale, height: geo.size.height * scale)) {
                    // resizable は Image のうちに付ける（keepColor のあとは Image ではなくなる）
                    Image(decorative: image, scale: scale)
                        .resizable()
                        .keepColor()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                    PhotoShade(top: shade.top, bottom: shade.bottom)
                }
                content()
                    .environment(\.onPhoto, true)
                    // 細かい絵柄の上でも字のふちが溶けないように、薄い影を付ける
                    .shadow(color: .black.opacity(0.55), radius: 1.5)
                    .frame(width: geo.size.width, height: geo.size.height)
            }
        }
    }
}

/// 写真の上の字を読めるようにする暗がり。上から下へ濃くなる。
/// 色を抜いた表示では図形の黒が白に変わって字が読めなくなるので、画像で持って元の色のまま出す
struct PhotoShade: View {
    let top: CGFloat
    let bottom: CGFloat
    var body: some View {
        Image(uiImage: Self.image(top: top, bottom: bottom)).resizable().keepColor().accessibilityHidden(true)
    }

    static func image(top: CGFloat, bottom: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 1, height: 64), format: format).image { context in
            for y in 0..<64 {
                // 上の 1/10 は top のまま。そこから下へ滑らかに濃く
                let t = max(0, (CGFloat(y) / 63 - 0.1) / 0.9)
                UIColor(white: 0, alpha: top + (bottom - top) * t * t * (3 - 2 * t)).setFill()
                context.fill(CGRect(x: 0, y: y, width: 1, height: 1))
            }
        }
    }
}
