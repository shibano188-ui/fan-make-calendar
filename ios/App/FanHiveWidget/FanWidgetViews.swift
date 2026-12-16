import AppIntents
import SwiftUI
import WidgetKit

enum CardSize {
    case small, medium, large, rectangular, circular

    var base: CGSize {
        switch self {
        case .small: return CGSize(width: 170, height: 170)
        case .medium: return CGSize(width: 364, height: 170)
        case .large: return CGSize(width: 364, height: 382)
        case .rectangular: return CGSize(width: 160, height: 72)
        case .circular: return CGSize(width: 72, height: 72)
        }
    }
}

/// 1枚ぶんの中身
struct Card {
    let plan: Plan
    /// 写真を渡していなければ nil
    let photo: WidgetPhoto?
}

// MARK: A 次の予定

struct NextCard: View {
    @Environment(\.k) private var k
    let card: Card
    let size: CardSize

    private var plan: Plan { card.plan }

    private func big(_ item: PlanItem) -> Big {
        if let range = plan.countdown(item) { return .countdown(range) }
        let days = plan.days(to: item.day)
        if days > 0 { return .days(days) }
        return item.time.map { .clock($0.label) } ?? .word("今日")
    }
    private func label(_ item: PlanItem) -> String? {
        if plan.days(to: item.day) > 0 || plan.countdown(item) != nil { return item.kind.word.map { $0 + "まで" } ?? "あと" }
        if item.kind == .deadline { return "今日が締切" }
        // 言葉の無い種類（誕生日）の当日は、下に大きく「今日」と出るので見出しは要らない
        return item.kind.word.map { "今日 " + $0 } ?? (item.time == nil ? nil : "今日")
    }

    var body: some View {
        let open = plan.open
        if let item = open.first {
            let image = card.photo?.image(grid: nil)
            Group {
                if size == .medium { medium(item, next: open.dropFirst().first, image) }
                else if let image {
                    PhotoCard(image: image) {
                        BigText(big: big(item), size: 40, long: 40, unit: 14, line: 0.95)
                        NameAndKind(item: item, size: 13)
                    }
                } else { plain(item) }
            }
            .widgetURL(fanWidgetURL(item))
        } else {
            EmptyNote(text: size == .medium ? EmptyNote.hintLine : EmptyNote.hint).widgetURL(fanWidgetURL(nil))
        }
    }

    private func plain(_ item: PlanItem) -> some View {
        VStack(alignment: .leading, spacing: 3 * k) {
            if let label = label(item) { KindLabel(label, 12, red: item.kind == .deadline) }
            BigText(big: big(item), size: 64, long: 44, unit: 15, tracking: -0.04)
            Spacer(minLength: 0)
            Name(item.title, 14, lines: 2)
        }
        .foregroundStyle(Ink.ink)
        .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 15 * k, trailing: 16 * k))
    }

    private func medium(_ item: PlanItem, next: PlanItem?, _ image: UIImage?) -> some View {
        PhotoSplit(image: image) {
            if let label = label(item) { KindLabel(label, 12, red: item.kind == .deadline) }
            BigText(big: big(item), size: 46, long: 46, unit: 15).padding(.top, 3 * k)
            Name(item.title, 14, lines: 2).padding(.top, 5 * k)
            Spacer(minLength: 0)
            if let next {
                Link(destination: fanWidgetURL(next)) {
                    Foot {
                        When(item: next, plan: plan, size: 14)
                        NameAndKind(item: next, size: 12, weight: .regular)
                    }
                }
            }
        }
        .foregroundStyle(Ink.ink)
    }
}

/// 「12/23」。今日なら時刻、時刻も無ければ「今日」
struct When: View {
    let item: PlanItem
    let plan: Plan
    let size: CGFloat
    var heavy = false
    var even = false
    var body: some View {
        if item.day != plan.today {
            Num(item.day.label, size, heavy: heavy, even: even)
        } else if let time = item.time {
            Num(time.label, size, heavy: heavy, even: even)
        } else {
            Jp("今日", size * 0.86, heavy ? .heavy : .bold)
        }
    }
}

// MARK: B だんだん見える写真

struct FocusCard: View {
    @Environment(\.k) private var k
    let card: Card
    let size: CardSize

    private var plan: Plan { card.plan }

    var body: some View {
        let item = plan.focus
        if item == nil && card.photo == nil && plan.upcoming.isEmpty {
            EmptyNote(text: size == .medium ? EmptyNote.hintLine : EmptyNote.hint).widgetURL(fanWidgetURL(nil))
        } else {
            let left = item.map { plan.days(to: $0.day) }
            let grid = left.flatMap(Plan.grid(daysLeft:))
            let photo = card.photo?.image(grid: grid)
            // 写真が無いときは、残り日数によらず作品の色の四角
            let image = photo ?? WidgetPhoto.mosaic(color: item?.color) ?? UIImage()
            let pixelated = photo == nil || grid != nil
            Group {
                if size == .medium, let item, let left {
                    medium(item, left, image, pixelated)
                } else {
                    PhotoCard(image: image, pixelated: pixelated, shade: item != nil) {
                        if let item, let left {
                            BigText(big: date(item, left), size: 40, long: 40, unit: 14, line: 0.95)
                            NameAndKind(item: item, size: 13)
                        }
                    }
                }
            }
            .widgetURL(fanWidgetURL(item))
        }
    }

    private func date(_ item: PlanItem, _ left: Int) -> Big { left == 0 ? .word("今日") : .clock(item.day.label) }

    private func medium(_ item: PlanItem, _ left: Int, _ image: UIImage, _ pixelated: Bool) -> some View {
        PhotoSplit(image: image, pixelated: pixelated) {
            if let word = item.kind.word { KindLabel(word, 12, red: item.kind == .deadline) }
            BigText(big: date(item, left), size: 46, long: 46, unit: 15).padding(.top, 3 * k)
            Name(item.title, 14, lines: 2).padding(.top, 5 * k)
            Spacer(minLength: 0)
            if let next = plan.nextDeadline {
                Link(destination: fanWidgetURL(next)) {
                    Foot {
                        KindLabel("次の締切", 12, red: true)
                        When(item: next, plan: plan, size: 14)
                    }
                }
            }
        }
        .foregroundStyle(Ink.ink)
    }
}

struct FocusLock: View {
    let card: Card
    let size: CardSize
    var body: some View {
        let plan = card.plan
        if let item = plan.focus {
            let left = plan.days(to: item.day)
            Group {
                if size == .circular {
                    LockCircle(days: left)
                } else {
                    HStack(spacing: 10) {
                        LockDots(on: Plan.dots(daysLeft: left))
                        VStack(alignment: .leading, spacing: 2) {
                            if left == 0 { Jp("今日", 20, .heavy) } else { Num(item.day.label, 24, heavy: false, line: 1.05) }
                            Name(item.title, 12)
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(maxHeight: .infinity)
                }
            }
            .widgetURL(fanWidgetURL(item))
        } else {
            LockEmpty(size: size)
        }
    }
}

/// 8×8 の点。日が近づくほど増える
struct LockDots: View {
    let on: Int
    var body: some View {
        VStack(spacing: 1.5) {
            ForEach(0..<8, id: \.self) { y in
                HStack(spacing: 1.5) {
                    ForEach(0..<8, id: \.self) { x in
                        Rectangle().fill(.white.opacity(y * 8 + x < on ? 1 : 0.25))
                    }
                }
            }
        }
        .frame(width: 56, height: 56)
        .accessibilityHidden(true)
    }
}

/// 丸い枠に「4日」。当日は「今日」、過ぎたら「−」
struct LockCircle: View {
    let days: Int
    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            if days == 0 {
                Jp("今日", 18, .heavy)
            } else if days < 0 {
                Jp("−", 18, .heavy)
            } else {
                VStack(spacing: 1) {
                    Num(String(days), days >= 100 ? 22 : 26, heavy: false, line: 0.95)
                    Jp("日", 10)
                }
            }
        }
    }
}

struct LockEmpty: View {
    let size: CardSize
    var text = EmptyNote.hint
    var body: some View {
        Group {
            if size == .circular {
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: "heart").font(.system(size: 22, weight: .bold))
                }
            } else {
                Text(verbatim: text).font(.system(size: 13, weight: .bold))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        }
        .widgetURL(fanWidgetURL(nil))
    }
}

// MARK: C 締切

struct DeadlineCard: View {
    @Environment(\.k) private var k
    @Environment(\.widgetRenderingMode) private var mode
    let card: Card
    let size: CardSize

    private var plan: Plan { card.plan }

    var body: some View {
        if plan.upcoming.isEmpty {
            EmptyNote(text: size == .small ? EmptyNote.hint : EmptyNote.hintLine).widgetURL(fanWidgetURL(nil))
        } else {
            Group {
                switch size {
                case .large: large
                case .medium: medium
                default: small
                }
            }
            .foregroundStyle(Ink.ink)
        }
    }

    // 小
    @ViewBuilder private var small: some View {
        let today = plan.todayDeadlines.filter { !plan.isDone($0) }
        if let first = today.first {
            VStack(alignment: .leading, spacing: 3 * k) {
                Jp("今日が締切", 12)
                BigText(big: .count(today.count), size: 64, long: 44, unit: 15, tracking: -0.04)
                Spacer(minLength: 0)
                Foot {
                    When(item: first, plan: plan, size: 14)
                    Name(first.title, 12)
                }
            }
            .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 15 * k, trailing: 16 * k))
            .widgetURL(fanWidgetURL(first))
        } else if let next = plan.laterDeadlines.first {
            VStack(alignment: .leading, spacing: 0) {
                KindLabel("次の締切", 12, red: true)
                Num(next.day.label, 44).padding(.top, 10 * k)
                Spacer(minLength: 0)
                Name(next.title, 14, lines: 2)
            }
            .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 15 * k, trailing: 16 * k))
            .widgetURL(fanWidgetURL(next))
        } else {
            EmptyNote(text: EmptyNote.noDeadline).widgetURL(fanWidgetURL(nil))
        }
    }

    // 中
    @ViewBuilder private var medium: some View {
        let today = plan.todayRows
        let rows = today.isEmpty ? Array(plan.laterDeadlines.prefix(3)) : today
        if rows.isEmpty {
            EmptyNote(text: EmptyNote.noDeadline).widgetURL(fanWidgetURL(nil))
        } else {
            let left = plan.todayDeadlines.filter { !plan.isDone($0) }.count
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    if today.isEmpty { KindLabel("次の締切", 13, red: true) } else { Jp("今日が締切", 13, .heavy) }
                    Spacer()
                    if left > 0 { pill("あと\(left)件") }
                }
                .frame(height: 21 * k)
                .padding(.trailing, 16 * k)
                VStack(spacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { i, item in
                        if i > 0 { Rule().padding(.trailing, 16 * k) }
                        row(item, check: !today.isEmpty).frame(height: 37 * k)
                    }
                }
                .padding(.top, 6 * k)
            }
            .padding(EdgeInsets(top: 13 * k, leading: 16 * k, bottom: 0, trailing: 0))
            .widgetURL(fanWidgetURL(rows.first))
        }
    }

    private func pill(_ text: String) -> some View {
        // 色を抜いた表示では塗ると字が消えるので、ふちだけにする
        Jp(text, 12, .heavy)
            .foregroundStyle(mode == .fullColor ? Ink.onYellow : Ink.ink)
            .padding(.horizontal, 9 * k)
            .frame(height: 21 * k)
            .background {
                if mode == .fullColor { Capsule().fill(Ink.yellow) } else { Capsule().strokeBorder(.white, lineWidth: 1.5) }
            }
    }

    private func row(_ item: PlanItem, check: Bool) -> some View {
        let done = check && plan.isDone(item)
        return HStack(spacing: 0) {
            Link(destination: fanWidgetURL(item)) {
                HStack(spacing: 10 * k) {
                    When(item: item, plan: plan, size: 18, even: true).frame(width: 54 * k, alignment: .leading)
                    Name(item.title, 13.5)
                    Spacer(minLength: 0)
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
                .opacity(done ? 0.35 : 1)
            }
            if check {
                // 丸は 22 でも、押せる所は行の端まで広く取る
                Button(intent: ToggleDoneIntent(id: item.id)) {
                    Group {
                        if done {
                            // チェックの所は抜けているので、色を抜いた表示でも形が残る
                            Image(systemName: "checkmark.circle.fill").resizable()
                        } else {
                            Circle().strokeBorder(mode == .fullColor ? Ink.line : .white.opacity(0.6), lineWidth: 2 * k)
                        }
                    }
                    .frame(width: 22 * k, height: 22 * k)
                    .padding(.leading, 11 * k)
                    .padding(.trailing, 17 * k)
                    .frame(maxHeight: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: (done ? "済を戻す " : "済にする ") + item.title))
            } else {
                Color.clear.frame(width: 16 * k)
            }
        }
    }

    // 大
    private var large: some View {
        let items = plan.weekItems
        // 7日のうちに無ければ、その先のいちばん近い1件
        let rows = items.isEmpty ? Array(plan.upcoming.prefix(1)) : Array(items.prefix(6))
        return VStack(alignment: .leading, spacing: 0) {
            Jp("これから7日", 13, .heavy)
            HStack(spacing: 0) {
                ForEach(plan.week, id: \.self) { day in weekDay(day, items.filter { $0.day == day }) }
            }
            .padding(.top, 8 * k)
            .padding(.bottom, 10 * k)
            ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                Rule()
                Link(destination: fanWidgetURL(item)) { weekRow(item) }.frame(maxHeight: 43 * k)
            }
            Spacer(minLength: 0)
        }
        .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 8 * k, trailing: 16 * k))
        .widgetURL(fanWidgetURL(rows.first))
    }

    private func weekDay(_ day: PlanDay, _ items: [PlanItem]) -> some View {
        let now = day == plan.today
        let full = mode == .fullColor
        return VStack(spacing: 0) {
            Jp(plan.weekday(day), 11, .regular).foregroundStyle(Ink.sub)
            Num(String(day.day), 17, heavy: false)
                .foregroundStyle(now && full ? Ink.onYellow : Ink.ink)
                .frame(width: 30 * k, height: 30 * k)
                .background {
                    if now { if full { Circle().fill(Ink.yellow) } else { Circle().strokeBorder(.white, lineWidth: 2) } }
                }
                .padding(.top, 3 * k)
                .padding(.bottom, 4 * k)
            // 塗りの赤が締切、白抜きがほか
            HStack(spacing: 3 * k) {
                ForEach(Array(items.prefix(4).enumerated()), id: \.offset) { _, item in
                    if item.kind == .deadline {
                        Circle().fill(Ink.red).widgetAccentable().frame(width: 6 * k, height: 6 * k)
                    } else {
                        Circle().strokeBorder(Ink.ink, lineWidth: 1.5 * k).frame(width: 6 * k, height: 6 * k)
                    }
                }
            }
            .frame(height: 6 * k)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(day.month)月\(day.day)日 予定\(items.count)件"))
    }

    private func weekRow(_ item: PlanItem) -> some View {
        let deadline = item.kind == .deadline
        return HStack(spacing: 6 * k) {
            When(item: item, plan: plan, size: 20, heavy: true, even: true).frame(width: 58 * k, alignment: .leading)
            Name(item.title, 14)
            Spacer(minLength: 0)
            if let word = item.kind.word {
                KindLabel(deadline && item.day == plan.today ? "今日が締切" : word, 11, red: deadline).fixedSize()
            }
        }
        .frame(maxHeight: .infinity)
        .contentShape(Rectangle())
        .opacity(plan.isDone(item) ? 0.35 : 1)
    }
}

struct DeadlineLock: View {
    let card: Card
    let size: CardSize
    var body: some View {
        let plan = card.plan
        let today = plan.todayDeadlines.filter { !plan.isDone($0) }
        if let item = today.first ?? plan.laterDeadlines.first {
            Group {
                if size == .circular {
                    LockCircle(days: plan.days(to: item.day))
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        Jp(today.isEmpty ? "次の締切" : "今日が締切 \(today.count)件", 12)
                        if !today.isEmpty && item.time == nil { Jp("今日", 20, .heavy) }
                        else { Num(today.isEmpty ? item.day.label : item.time?.label ?? "", 24, heavy: false, line: 1.05) }
                        Name(item.title, 12)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                }
            }
            .widgetURL(fanWidgetURL(item))
        } else {
            LockEmpty(size: size, text: plan.upcoming.isEmpty ? EmptyNote.hint : EmptyNote.noDeadline)
        }
    }
}

/// 種類と大きさから1枚を作る
struct FanCardView: View {
    let kind: FanWidgetKind
    let card: Card
    let size: CardSize
    var body: some View {
        switch size {
        case .rectangular, .circular:
            if kind == .deadline { DeadlineLock(card: card, size: size) } else { FocusLock(card: card, size: size) }
        default:
            Scaled(base: size.base) {
                switch kind {
                case .next: NextCard(card: card, size: size)
                case .focus: FocusCard(card: card, size: size)
                case .deadline: DeadlineCard(card: card, size: size)
                }
            }
        }
    }
}
