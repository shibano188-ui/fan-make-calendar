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

// MARK: 次の予定

extension Plan {
    /// いちばん大きい字。1時間前からは秒読み、当日は時刻か「今日」
    func big(_ item: PlanItem) -> Big {
        if let range = countdown(item) { return .countdown(range) }
        let left = days(to: item.day)
        if left > 0 { return .days(left) }
        return item.time.map { .clock($0.label) } ?? .word("今日")
    }
    /// 大きい字の上の見出し
    func label(_ item: PlanItem) -> String? {
        if days(to: item.day) > 0 || countdown(item) != nil { return item.kind.word.map { $0 + "まで" } ?? "あと" }
        if item.kind == .deadline { return "今日が締切" }
        // 言葉の無い種類（誕生日）の当日は、下に大きく「今日」と出るので見出しは要らない
        return item.kind.word.map { "今日 " + $0 } ?? (item.time == nil ? nil : "今日")
    }
}

struct NextCard: View {
    @Environment(\.k) private var k
    @Environment(\.onPhoto) private var onPhoto
    let plan: Plan
    let size: CardSize

    var body: some View {
        let open = plan.open
        if let item = open.first {
            Group {
                if size == .medium { medium(item, next: open.dropFirst().first) } else { small(item) }
            }
            .foregroundStyle(Ink.ink)
            .widgetURL(fanWidgetURL(item))
        } else {
            EmptyNote(text: size == .medium ? EmptyNote.hintLine : EmptyNote.hint).widgetURL(fanWidgetURL(nil))
        }
    }

    /// 写真の上では、写真が見えるように字を下に寄せる
    private func small(_ item: PlanItem) -> some View {
        VStack(alignment: .leading, spacing: 3 * k) {
            if onPhoto { Spacer(minLength: 0) }
            if let label = plan.label(item) { KindLabel(label, 12, red: item.kind == .deadline) }
            BigText(big: plan.big(item), size: onPhoto ? 52 : 64, long: 44, unit: 15, tracking: -0.04)
            if !onPhoto { Spacer(minLength: 0) }
            Name(item.title, 14, lines: 2)
        }
        .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 15 * k, trailing: 16 * k))
    }

    private func medium(_ item: PlanItem, next: PlanItem?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if onPhoto { Spacer(minLength: 0) }
            if let label = plan.label(item) { KindLabel(label, 12, red: item.kind == .deadline) }
            BigText(big: plan.big(item), size: 46, long: 46, unit: 15).padding(.top, 3 * k)
            // 写真の上は字を下に寄せて隙間を詰めているので、下に次の予定があるときは1行
            Name(item.title, 14, lines: onPhoto && next != nil ? 1 : 2).padding(.top, 5 * k)
            if onPhoto { Color.clear.frame(height: 10 * k) } else { Spacer(minLength: 0) }
            if let next {
                Link(destination: fanWidgetURL(next)) {
                    Foot {
                        When(item: next, plan: plan, size: 14)
                        NameAndKind(item: next, size: 12, weight: .regular)
                    }
                }
            }
        }
        .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 14 * k, trailing: 16 * k))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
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

/// ロック画面の「次の予定」。横長は見出し・あと何日・名前、丸はあと何日だけ
struct NextLock: View {
    let plan: Plan
    let size: CardSize
    var body: some View {
        if let item = plan.open.first {
            let left = plan.days(to: item.day)
            Group {
                if size == .circular {
                    LockCircle(days: left)
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        if let label = plan.label(item) { Jp(label, 12) }
                        if left > 0 {
                            HStack(alignment: .firstTextBaseline, spacing: 2) {
                                Num(String(left), 24, heavy: false, line: 1.05)
                                Jp("日", 12)
                            }
                        } else if let time = item.time {
                            Num(time.label, 24, heavy: false, line: 1.05)
                        } else {
                            Jp("今日", 20, .heavy)
                        }
                        Name(item.title, 12)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                }
            }
            .widgetURL(fanWidgetURL(item))
        } else {
            LockEmpty(size: size)
        }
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
    let plan: Plan
    let size: CardSize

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
            // 1件だけなら下が空くので、名前を2行まで出す
            let lines = rows.count == 1 ? 2 : 1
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
                        row(item, check: !today.isEmpty, lines: lines).frame(height: (lines == 1 ? 37 : 52) * k)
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

    private func row(_ item: PlanItem, check: Bool, lines: Int) -> some View {
        let done = check && plan.isDone(item)
        return HStack(spacing: 0) {
            Link(destination: fanWidgetURL(item)) {
                HStack(spacing: 10 * k) {
                    When(item: item, plan: plan, size: 18, even: true).frame(width: 54 * k, alignment: .leading)
                    Name(item.title, 13.5, lines: lines)
                    Spacer(minLength: 0)
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
                .opacity(done ? 0.35 : 1)
            }
            if check {
                // 丸は 22 でも、押せる所は行の端まで広く取る
                Button(intent: ToggleDoneIntent(id: item.id)) {
                    ZStack {
                        // 暗い表示でも見えるように、線の色より濃くする
                        Circle().strokeBorder(mode == .fullColor ? AnyShapeStyle(Ink.sub.opacity(0.55)) : AnyShapeStyle(.white.opacity(0.6)), lineWidth: 2 * k).opacity(done ? 0 : 1)
                        // チェックの所は抜けているので、色を抜いた表示でも形が残る
                        Image(systemName: "checkmark.circle.fill").resizable().opacity(done ? 1 : 0)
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
        // 6行入る所に3行までなら、名前を2行まで出す
        let lines = rows.count <= 3 ? 2 : 1
        return VStack(alignment: .leading, spacing: 0) {
            Jp("これから7日", 13, .heavy)
            HStack(spacing: 0) {
                ForEach(plan.week, id: \.self) { day in weekDay(day, items.filter { $0.day == day }) }
            }
            .padding(.top, 8 * k)
            .padding(.bottom, 10 * k)
            ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                Rule()
                Link(destination: fanWidgetURL(item)) { weekRow(item, lines: lines) }.frame(maxHeight: (lines == 1 ? 43 : 52) * k)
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

    private func weekRow(_ item: PlanItem, lines: Int) -> some View {
        let deadline = item.kind == .deadline
        return HStack(spacing: 6 * k) {
            When(item: item, plan: plan, size: 20, heavy: true, even: true).frame(width: 58 * k, alignment: .leading)
            Name(item.title, 14, lines: lines)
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
    let plan: Plan
    let size: CardSize
    var body: some View {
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

// MARK: カレンダー

/// 月の表の寸法（見本の大きさでの値）
struct GridStyle {
    let number: CGFloat
    let circle: CGFloat
    let dot: CGFloat
    let row: CGFloat
    var weekdays = false

    /// 小・中の左。6行の月は少し詰める
    static func compact(_ month: PlanMonth) -> GridStyle {
        month.weeks > 5 ? GridStyle(number: 12, circle: 17, dot: 4, row: 21.5) : GridStyle(number: 13, circle: 19, dot: 4.5, row: 25.5)
    }
    static func large(_ month: PlanMonth) -> GridStyle {
        GridStyle(number: 15, circle: 25, dot: 5, row: month.weeks > 5 ? 32 : 34, weekdays: true)
    }
}

/// 今月の表。日曜始まり。点は 赤＝締切、灰＝ほかの予定。今日は黄色の丸
struct MonthGrid: View {
    @Environment(\.k) private var k
    @Environment(\.onPhoto) private var onPhoto
    @Environment(\.widgetRenderingMode) private var mode
    let plan: Plan
    let style: GridStyle

    private static let weekdays = ["日", "月", "火", "水", "木", "金", "土"]

    var body: some View {
        let month = plan.month
        let cells = month.cells
        VStack(spacing: 0) {
            if style.weekdays {
                HStack(spacing: 0) {
                    ForEach(0..<7, id: \.self) { i in
                        Jp(Self.weekdays[i], 11, .regular).foregroundStyle(Ink.sub).frame(maxWidth: .infinity)
                    }
                }
                .padding(.bottom, 4 * k)
            }
            ForEach(0..<month.weeks, id: \.self) { w in
                HStack(spacing: 0) {
                    ForEach(0..<7, id: \.self) { i in
                        Group {
                            if let day = cells[w * 7 + i] { cell(day) } else { Color.clear }
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .frame(height: style.row * k)
            }
        }
    }

    private func cell(_ day: PlanDay) -> some View {
        let now = day == plan.today
        let full = mode == .fullColor
        let mark = plan.mark(day)
        return VStack(spacing: 1 * k) {
            Num(String(day.day), style.number, heavy: now, tracking: 0)
                .foregroundStyle(now && full ? Ink.onYellow : Ink.ink)
                .opacity(day < plan.today ? (onPhoto ? 0.6 : 0.4) : 1)
                .frame(width: style.circle * k, height: style.circle * k)
                .background {
                    // 色を抜いた表示では塗ると字が消えるので、ふちだけにする
                    if now { if full { Circle().fill(Ink.yellow) } else { Circle().strokeBorder(.white, lineWidth: 1.5 * k) } }
                }
            HStack(spacing: 2 * k) {
                if mark.deadline > 0 { Circle().fill(Ink.red).widgetAccentable().frame(width: style.dot * k, height: style.dot * k) }
                if mark.other > 0 { Circle().fill(Ink.sub).frame(width: style.dot * k, height: style.dot * k) }
            }
            .frame(height: style.dot * k)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(day.month)月\(day.day)日" + (mark.deadline > 0 ? " 締切\(mark.deadline)件" : "")
                                 + (mark.other > 0 ? " 予定\(mark.other)件" : "")))
    }
}

struct CalendarCard: View {
    @Environment(\.k) private var k
    let plan: Plan
    let size: CardSize

    private var title: some View { Jp("\(plan.month.month)月", size == .large ? 15 : 13, .heavy) }

    var body: some View {
        Group {
            switch size {
            case .large: large
            case .medium: medium
            default: small
            }
        }
        .foregroundStyle(Ink.ink)
        .widgetURL(fanWidgetURL(nil))
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 3 * k) {
            title.padding(.leading, 4 * k)
            MonthGrid(plan: plan, style: .compact(plan.month))
            Spacer(minLength: 0)
        }
        .padding(EdgeInsets(top: 12 * k, leading: 9 * k, bottom: 6 * k, trailing: 9 * k))
    }

    private var medium: some View {
        let rows = Array(plan.open.prefix(3))
        return HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 3 * k) {
                title.padding(.leading, 4 * k)
                MonthGrid(plan: plan, style: .compact(plan.month))
                Spacer(minLength: 0)
            }
            .frame(width: 160 * k)
            .padding(EdgeInsets(top: 12 * k, leading: 9 * k, bottom: 6 * k, trailing: 12 * k))
            Rule(vertical: true).padding(.vertical, 14 * k)
            Group {
                if rows.isEmpty {
                    EmptyNote(text: plan.data.items.isEmpty && plan.data.written == nil ? EmptyNote.hint : EmptyNote.noPlan)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.offset) { i, item in
                            if i > 0 { Rule() }
                            // 3件入る所に2件までなら、名前を2行まで出す
                            Link(destination: fanWidgetURL(item)) { stacked(item, lines: rows.count < 3 ? 2 : 1) }
                        }
                        if rows.count < 3 { Spacer(minLength: 0) }
                    }
                    .padding(EdgeInsets(top: 8 * k, leading: 14 * k, bottom: 8 * k, trailing: 14 * k))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// 中の右の1件。日付と種類、下に名前
    private func stacked(_ item: PlanItem, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 2 * k) {
            HStack(alignment: .firstTextBaseline, spacing: 6 * k) {
                When(item: item, plan: plan, size: 15)
                if let word = item.kind.word { KindLabel(item.kind == .deadline && item.day == plan.today ? "今日が締切" : word, 11, red: item.kind == .deadline) }
            }
            Name(item.title, 12.5, lines: lines)
        }
        .frame(maxWidth: .infinity, maxHeight: (lines == 1 ? 44 : 62) * k, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var large: some View {
        let rows = Array(plan.open.prefix(3))
        return VStack(alignment: .leading, spacing: 0) {
            title
            MonthGrid(plan: plan, style: .large(plan.month)).padding(.top, 8 * k)
            Spacer(minLength: 4 * k)
            if rows.isEmpty {
                Rule()
                Jp(plan.data.items.isEmpty && plan.data.written == nil ? EmptyNote.hintLine : "これからの予定はありません", 13)
                    .foregroundStyle(Ink.sub)
                    .frame(height: 36 * k)
            }
            // 3件入る所に2件までなら、名前を2行まで出す
            let lines = rows.count < 3 ? 2 : 1
            ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                Rule()
                Link(destination: fanWidgetURL(item)) { ItemRow(item: item, plan: plan, lines: lines) }.frame(height: (lines == 1 ? 36 : 46) * k)
            }
        }
        .padding(EdgeInsets(top: 14 * k, leading: 16 * k, bottom: 6 * k, trailing: 16 * k))
    }
}

/// 一覧の1行。日付・名前・種類
struct ItemRow: View {
    @Environment(\.k) private var k
    let item: PlanItem
    let plan: Plan
    var lines = 1
    var body: some View {
        let deadline = item.kind == .deadline
        HStack(spacing: 6 * k) {
            When(item: item, plan: plan, size: 18, heavy: true, even: true).frame(width: 56 * k, alignment: .leading)
            Name(item.title, 14, lines: lines)
            Spacer(minLength: 0)
            if let word = item.kind.word {
                KindLabel(deadline && item.day == plan.today ? "今日が締切" : word, 11, red: deadline).fixedSize()
            }
        }
        .frame(maxHeight: .infinity)
        .contentShape(Rectangle())
    }
}

// MARK: 今月の目安

struct MoneyCard: View {
    @Environment(\.k) private var k
    @Environment(\.onPhoto) private var onPhoto
    let plan: Plan
    let size: CardSize

    var body: some View {
        Group {
            if plan.data.money == nil && plan.data.written == nil {
                EmptyNote(text: size == .medium ? EmptyNote.hintLine : EmptyNote.hint)
            } else if !plan.moneyKnown {
                EmptyNote(text: EmptyNote.stale)
            } else if let money = plan.money {
                HStack(spacing: 0) {
                    summary(money)
                    if size == .medium && !money.parts.isEmpty {
                        Rule(vertical: true).padding(.vertical, 14 * k)
                        parts(money)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    title
                    Spacer(minLength: 0)
                    Text(verbatim: size == .medium ? "値段のある予定はありません" : EmptyNote.noMoney)
                        .font(.system(size: 13 * k, weight: .bold))
                        .lineSpacing(3 * k)
                        .foregroundStyle(Ink.sub)
                    Spacer(minLength: 0)
                }
                .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 15 * k, trailing: 16 * k))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .foregroundStyle(Ink.ink)
        .widgetURL(fanWidgetURL(nil))
    }

    private var title: some View { Jp("\(plan.month.month)月の目安", 12).foregroundStyle(Ink.sub) }

    private func summary(_ money: PlanMoney) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // 写真の上では、写真が見えるように字を下に寄せる
            if onPhoto { Spacer(minLength: 0) }
            title
            // ¥1,234,567〜 でも切らずに縮める
            Num(money.label, 30).minimumScaleFactor(0.4).padding(.top, 8 * k)
            if onPhoto { Color.clear.frame(height: 8 * k) } else { Spacer(minLength: 0) }
            HStack(alignment: .firstTextBaseline, spacing: 1 * k) {
                Num(String(money.count), 17)
                Jp("件", 12)
            }
            if money.unpriced > 0 {
                Jp("値段未定 \(money.unpriced)件", 12, .regular).foregroundStyle(Ink.sub).padding(.top, 2 * k)
            }
        }
        .padding(EdgeInsets(top: 15 * k, leading: 16 * k, bottom: 14 * k, trailing: 16 * k))
        .frame(width: size == .medium ? 170 * k : nil)
        .frame(maxWidth: size == .medium ? nil : .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func parts(_ money: PlanMoney) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(money.parts.enumerated()), id: \.offset) { i, part in
                if i > 0 { Rule() }
                HStack(alignment: .firstTextBaseline, spacing: 8 * k) {
                    KindLabel(part.word, 12, red: part.word == "締切").fixedSize()
                    Spacer(minLength: 0)
                    Num(PlanMoney.yen(part.yen), 16, heavy: false).minimumScaleFactor(0.5)
                }
                .frame(height: 40 * k)
            }
        }
        .padding(.horizontal, 16 * k)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// 種類と大きさから1枚を作る。photo があれば背景に敷く（ロック画面には敷かない）
struct FanCardView: View {
    let kind: FanWidgetKind
    let plan: Plan
    let size: CardSize
    var photo: URL?

    /// 暗がりの濃さ（上・下）。字の多い締切・カレンダーは全体を、次の予定・目安は下を濃く
    private var shade: (top: CGFloat, bottom: CGFloat) {
        switch kind {
        case .deadline, .calendar: return (0.55, 0.65)
        case .money where size == .medium: return (0.45, 0.65)
        case .next where size == .medium: return (0.3, 0.72)
        default: return (0.12, 0.72)
        }
    }

    var body: some View {
        switch size {
        case .rectangular, .circular:
            if kind == .deadline { DeadlineLock(plan: plan, size: size) } else { NextLock(plan: plan, size: size) }
        default:
            if let photo {
                PhotoBackdrop(url: photo, shade: shade) { card }
            } else {
                card
            }
        }
    }

    private var card: some View {
        Scaled(base: size.base) {
            switch kind {
            case .next: NextCard(plan: plan, size: size)
            case .deadline: DeadlineCard(plan: plan, size: size)
            case .calendar: CalendarCard(plan: plan, size: size)
            case .money: MoneyCard(plan: plan, size: size)
            case .board: BoardPlate(plan: plan, size: size, mode: plan.data.board)
            }
        }
    }
}
