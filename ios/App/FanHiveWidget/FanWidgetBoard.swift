import SwiftUI
import WidgetKit

// ステッカーのボード（5つ目のウィジェット）。
// 天板とステッカーはアプリ（Web）が大きさごとに1枚の絵に焼いて渡す（FanWidget.setBoard）。ここではそれを敷き、上に白い札を貼って予定を書く。
// 札の場所と大きさはアプリと取り決めてある（アプリはそこを避けてステッカーを並べる）。変えるときは Web・Android と一緒に。

/// 札の色。地は白・字は黒のまま（暗い表示でも白い紙）。色を抜いた表示では、札を暗い画像にして字を白にする
struct PlateInk: ShapeStyle {
    let color: UInt32
    let plain: Color
    func resolve(in environment: EnvironmentValues) -> Color {
        environment.widgetRenderingMode == .fullColor ? Color(boardRGB(color)) : plain
    }

    static let ink = PlateInk(color: 0x111111, plain: .white)
    static let sub = PlateInk(color: 0x77767d, plain: .white.opacity(0.72))
    static let line = PlateInk(color: 0xe6e5ea, plain: .white.opacity(0.28))
    /// 締切。今の next と同じ赤（白い紙の上なので、暗い表示でも明るい側の赤）
    static let red = PlateInk(color: 0xe5352b, plain: .white)
}

func boardRGB(_ v: UInt32) -> UIColor {
    UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

/// 絵がまだ無いときの地（無地の薄い灰色。暗い表示でも同じ）
let boardGround = Color(boardRGB(0xe7e6e3))

extension FanWidgetStore.Board {
    init(_ size: CardSize) {
        switch size {
        case .medium: self = .M
        case .large: self = .L
        default: self = .S
        }
    }
}

struct BoardCard: View {
    @Environment(\.displayScale) private var scale
    @Environment(\.widgetRenderingMode) private var renderingMode
    let plan: Plan
    let size: CardSize
    let mode: BoardMode
    /// 焼いた絵。まだ無ければ nil
    let picture: URL?

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let picture, let image = FanWidgetPhoto.load(picture, fill: CGSize(width: geo.size.width * scale, height: geo.size.height * scale)) {
                    // 枠の形が違う端末では、中央を基準に埋めて切る
                    Image(decorative: image, scale: scale)
                        .resizable()
                        .keepColor()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .clipped()
                } else if renderingMode == .fullColor {
                    // 色を抜いた表示では塗らない（白い板になる）。iOS の地のまま
                    boardGround
                }
                Scaled(base: size.base) { BoardPlate(plan: plan, size: size, mode: mode) }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .widgetURL(url)
    }

    /// 札の外を押したとき。小は札も同じ口しか無いので、札の予定を開く
    private var url: URL {
        if picture == nil { return fanWidgetURL(path: "/stickers") }
        if size == .small, !(mode == .stk && plan.open.isEmpty) { return fanWidgetURL(plan.open.first) }
        return fanWidgetURL(nil)
    }
}

/// 札の場所と中身。寸法は見本の大きさ（小 170×170・中 364×170・大 364×382）での値
struct BoardPlate: View {
    @Environment(\.k) private var k
    let plan: Plan
    let size: CardSize
    let mode: BoardMode

    /// 札の大きさ。nil は札を出さない
    private var frame: CGSize? {
        let w = size.base.width, h = size.base.height
        switch (size, mode) {
        case (.medium, .plan): return CGSize(width: (w * 0.62).rounded(), height: h - 16)
        case (.large, .plan): return CGSize(width: w - 16, height: (h * 0.54).rounded())
        case (.medium, .stk): return CGSize(width: 120, height: 54)
        case (.large, .stk): return CGSize(width: 132, height: 54)
        case (_, .plan): return CGSize(width: w - 16, height: 74)
        case (_, .stk): return plan.open.isEmpty ? nil : CGSize(width: 74, height: 38)
        }
    }

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Color.clear
            if let frame {
                Plate { content }
                    .frame(width: frame.width * k, height: frame.height * k)
                    .padding(8 * k)
            }
        }
    }

    @ViewBuilder private var content: some View {
        let open = plan.open
        if open.isEmpty {
            Jp("予定はありません", 12)
                .minimumScaleFactor(0.7)
                .foregroundStyle(PlateInk.sub)
                .padding(.horizontal, 12 * k)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            switch (size, mode) {
            case (.small, .plan): one(open[0])
            case (.small, .stk): time(open[0])
            case (_, .stk): Link(destination: fanWidgetURL(open[0])) { pair(open[0]) }
            case (.medium, _): list(Array(open.prefix(3)), kindWord: false)
            default: list(Array(open.prefix(4)), kindWord: true)
            }
        }
    }

    /// 「今日が締切／23:59／名前」
    private func one(_ item: PlanItem) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if let word = kindWord(item) { Jp(word, 11).foregroundStyle(tone(item)).widgetAccentable(isRed(item)) }
            Spacer(minLength: 0)
            BoardWhen(item: item, plan: plan, size: 27).foregroundStyle(tone(item, main: true)).widgetAccentable(isRed(item))
            Spacer(minLength: 0)
            Name(item.title, 12).foregroundStyle(PlateInk.ink)
        }
        .padding(EdgeInsets(top: 8 * k, leading: 11 * k, bottom: 8 * k, trailing: 11 * k))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    /// 小さい札。時刻か日付だけ
    private func time(_ item: PlanItem) -> some View {
        BoardWhen(item: item, plan: plan, size: 20)
            .minimumScaleFactor(0.6)
            .foregroundStyle(tone(item, main: true)).widgetAccentable(isRed(item))
            .padding(.horizontal, 10 * k)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    /// 「23:59 締切／名前」
    private func pair(_ item: PlanItem) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 6 * k) {
                BoardWhen(item: item, plan: plan, size: 21).foregroundStyle(tone(item, main: true)).widgetAccentable(isRed(item))
                if let word = item.kind.word { Jp(word, 11).foregroundStyle(tone(item)).widgetAccentable(isRed(item)).fixedSize() }
            }
            Spacer(minLength: 0)
            Name(item.title, 11).foregroundStyle(PlateInk.ink)
        }
        .padding(EdgeInsets(top: 7 * k, leading: 11 * k, bottom: 7 * k, trailing: 10 * k))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    /// 「これから」＋行。大は右に今日の日付、行の右に種類
    private func list(_ rows: [PlanItem], kindWord: Bool) -> some View {
        let large = size == .large
        // 入る行数の半分までなら、行を高くして名前を2行まで出す
        let lines = rows.count <= (large ? 2 : 1) ? 2 : 1
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Jp("これから", large ? 13 : 12, .heavy).foregroundStyle(PlateInk.ink)
                Spacer(minLength: 0)
                if large { Jp("今日 \(plan.today.label)", 11).foregroundStyle(PlateInk.sub) }
            }
            .padding(.bottom, 4 * k)
            ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                Rectangle().fill(PlateInk.line).frame(height: 1)
                // 行の高さは札を埋める割り（中 3行・大 4行）。少ないときは上に詰める
                Link(destination: fanWidgetURL(item)) { row(item, kindWord: kindWord, lines: lines) }
                    .frame(height: (lines == 2 ? 56 : large ? 41 : 40) * k)
            }
            Spacer(minLength: 0)
        }
        .padding(EdgeInsets(top: 10 * k, leading: 13 * k, bottom: large ? 4 * k : 2 * k, trailing: 13 * k))
    }

    private func row(_ item: PlanItem, kindWord: Bool, lines: Int) -> some View {
        let large = size == .large
        return HStack(spacing: 7 * k) {
            BoardWhen(item: item, plan: plan, size: large ? 19 : 18)
                .foregroundStyle(tone(item, main: true)).widgetAccentable(isRed(item))
                .frame(width: (large ? 56 : 52) * k, alignment: .leading)
            Name(item.title, large ? 14 : 13, lines: lines).foregroundStyle(PlateInk.ink)
            Spacer(minLength: 0)
            if kindWord, let word = self.kindWord(item) {
                Jp(word, 11).foregroundStyle(tone(item)).widgetAccentable(isRed(item)).fixedSize()
            }
        }
        .frame(maxHeight: .infinity)
        .contentShape(Rectangle())
    }

    private func isRed(_ item: PlanItem) -> Bool { item.kind == .deadline }
    /// 締切は赤。ほかは、日付は黒・言葉は灰
    private func tone(_ item: PlanItem, main: Bool = false) -> PlateInk { isRed(item) ? .red : (main ? .ink : .sub) }
    /// 一覧と同じ言葉。今日の締切は「今日が締切」
    private func kindWord(_ item: PlanItem) -> String? {
        item.kind == .deadline && item.day == plan.today ? "今日が締切" : item.kind.word
    }
}

/// 白い札。色を抜いた表示では、白い紙だと字が消えるので、暗い画像（元の色のまま出る）にふちを付ける
struct Plate<Content: View>: View {
    @Environment(\.k) private var k
    @Environment(\.widgetRenderingMode) private var renderingMode
    @ViewBuilder let content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14 * k, style: .continuous)
        content()
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background {
                if renderingMode == .fullColor {
                    shape.fill(Color.white)
                        .shadow(color: .black.opacity(0.24), radius: 1.5 * k, y: 1 * k)
                        .overlay { shape.strokeBorder(Color.black.opacity(0.08), lineWidth: 0.5) }
                } else {
                    Image(uiImage: plateDim).resizable().keepColor().clipShape(shape)
                        .overlay { shape.strokeBorder(Color.white.opacity(0.45), lineWidth: 1) }
                }
            }
    }

}

/// 色を抜いた表示の札の地（暗い画像。図形の黒は白に変わるので画像で持つ）
private let plateDim: UIImage = {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { context in
        UIColor(white: 0, alpha: 0.62).setFill()
        context.fill(CGRect(x: 0, y: 0, width: 1, height: 1))
    }
}()

/// 札の日付。今日なら時刻、時刻も無ければ「今日」。Outfit の太字
struct BoardWhen: View {
    let item: PlanItem
    let plan: Plan
    let size: CGFloat
    var body: some View {
        if item.day != plan.today {
            Num(item.day.label, size, heavy: false, tracking: -0.02)
        } else if let time = item.time {
            Num(time.label, size, heavy: false, tracking: -0.02)
        } else {
            Jp("今日", size * 0.82, .heavy)
        }
    }
}
