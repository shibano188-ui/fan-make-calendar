import AppIntents
import SwiftUI
import WidgetKit

// iOS のホーム画面・ロック画面のウィジェット（5つ）。
// 予定は、本体の FanWidget プラグイン（App/FanWidgetPlugin.swift）が App Group に置いた物を読むだけ。通信はしない。

@main
struct FanHiveWidgetBundle: WidgetBundle {
    var body: some Widget {
        NextWidget()
        DeadlineWidget()
        CalendarWidget()
        MoneyWidget()
        BoardWidget()
    }
}

struct FanEntry: TimelineEntry {
    let date: Date
    let data: PlanData
    let done: Set<String>
    /// 背景の写真（全部に敷く共通の1枚）。置いていなければ nil（どの種類に敷くかは data.photo）
    var photo: URL?
    /// 種類ごとの写真（あれば共通の1枚より先）
    var photos: [FanWidgetKind: URL] = [:]
    /// ステッカーのボードの絵（3枚そろっている置き場所）。まだ無ければ nil
    var board: FanWidgetStore?

    var plan: Plan { Plan(data: data, done: done, now: date) }

    static func load(at date: Date) -> FanEntry {
        guard let store = FanWidgetStore.shared() else { return FanEntry(date: date, data: PlanData(), done: []) }
        let shared = FileManager.default.fileExists(atPath: store.photoURL.path) ? store.photoURL : nil
        return FanEntry(date: date, data: PlanData(json: store.readData(), written: store.dataWritten()), done: Set(store.readDone()),
                        photo: shared, photos: Dictionary(uniqueKeysWithValues: store.photoKinds.map { ($0, store.photoURL($0)) }),
                        board: store.hasBoard ? store : nil)
    }

    /// ウィジェットを選ぶ画面の見本。名前は架空
    static func sample(_ kind: FanWidgetKind, at date: Date) -> FanEntry {
        let calendar = planCalendar()
        let today = PlanDay(date, calendar)
        func day(_ n: Int) -> PlanDay { today.adding(n, calendar) }
        var items = [
            PlanItem(id: "s1", title: "アクリルスタンド 第2弾", kind: .deadline, day: day(4)),
            PlanItem(id: "s2", title: "描き下ろし缶バッジ", kind: .start, day: day(kind == .deadline ? 2 : 8)),
            PlanItem(id: "s0", title: "ぬいぐるみ", kind: .release, day: day(6)),
        ]
        if kind == .deadline {
            // いつ見ても「過ぎた」にならないように、時刻は見本のための 0 時を基準に出す
            items = [
                PlanItem(id: "s3", title: "トレーディング缶バッジ", kind: .deadline, day: today, time: PlanTime(hour: 18, minute: 0)),
                PlanItem(id: "s4", title: "複製原画", kind: .deadline, day: today, time: PlanTime(hour: 21, minute: 0)),
                PlanItem(id: "s5", title: "アクリルスタンド 第2弾", kind: .deadline, day: today, time: PlanTime(hour: 23, minute: 59)),
                PlanItem(id: "s6", title: "原画展 前売券", kind: .deadline, day: day(4)),
            ] + items.dropFirst()
        }
        // カレンダーの点は、今月の決まった日に（設定の画面の見本と同じ）
        let month = PlanMonth(today)
        var marks: [PlanDay: PlanMark] = [:]
        for (d, deadline, other) in [(6, 0, 1), (12, 1, 0), (18, 1, 1), (20, 0, 1), (25, 1, 0)] {
            marks[PlanDay(year: month.year, month: month.month, day: d)] = PlanMark(deadline: deadline, other: other)
        }
        let money = [PlanMoney(month: month, yen: 12800, count: 5, sum: [4800, 6000, 2000])]
        return FanEntry(date: kind == .deadline ? today.start(calendar) : date,
                        data: PlanData(items: items, marks: marks, money: money, written: date), done: ["s3"])
    }
}

struct FanProvider: TimelineProvider {
    let kind: FanWidgetKind

    func placeholder(in context: Context) -> FanEntry { .sample(kind, at: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (FanEntry) -> Void) {
        let now = Date()
        let mine = FanEntry.load(at: now)
        let plan = mine.plan
        // 選ぶ画面では、自分の予定があればそれを、無ければ見本を見せる
        let enough: Bool
        switch kind {
        case .next: enough = !plan.open.isEmpty
        case .deadline: enough = plan.nextDeadline != nil
        case .calendar: enough = !plan.open.isEmpty || !mine.data.marks.isEmpty
        case .money: enough = plan.money != nil
        case .board: enough = mine.board != nil || !plan.open.isEmpty
        }
        completion(context.isPreview && !enough ? .sample(kind, at: now) : mine)
    }

    /// 0時と予定の時刻ごとに、先のぶんまで作っておく（アプリを開かなくても日付・月が変わる）。
    /// 8回ぶんまで作り、その次に変わる時刻になったら作り直す
    func getTimeline(in context: Context, completion: @escaping (Timeline<FanEntry>) -> Void) {
        let now = Date()
        let first = FanEntry.load(at: now)
        let changes = Plan.changes(data: first.data, after: now, countdown: kind == .next, limit: 8)
        let entries = [first] + changes.dropLast().map {
            FanEntry(date: $0, data: first.data, done: first.done, photo: first.photo, photos: first.photos, board: first.board)
        }
        completion(Timeline(entries: entries, policy: changes.last.map { .after($0) } ?? .atEnd))
    }
}

/// 締切の丸。済の印を端末に覚えて、ほかのウィジェットにも映す
struct ToggleDoneIntent: AppIntent {
    static let title: LocalizedStringResource = "締切を済にする"
    static let isDiscoverable = false

    @Parameter(title: "予定") var id: String

    init() {}
    init(id: String) { self.id = id }

    func perform() async throws -> some IntentResult {
        try? FanWidgetStore.shared()?.toggleDone(id)
        // 押されたウィジェット（締切）は iOS が描き直す。重ねて頼まず、済を映すほかの3つだけ頼む
        for kind in [FanWidgetKind.next, .calendar, .board] { WidgetCenter.shared.reloadTimelines(ofKind: kind.rawValue) }
        return .result()
    }
}

struct FanWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let kind: FanWidgetKind
    let entry: FanEntry

    private var size: CardSize {
        switch family {
        case .systemMedium: return .medium
        case .systemLarge: return .large
        case .accessoryRectangular: return .rectangular
        case .accessoryCircular: return .circular
        default: return .small
        }
    }

    var body: some View {
        if kind == .board {
            BoardCard(plan: entry.plan, size: size, mode: entry.data.board, picture: entry.board?.boardURL(.init(size)))
                // 絵は中身のほうに置いてあるので、StandBy・色を抜いた表示でも残る
                .containerBackground(for: .widget) { boardGround }
        } else {
            FanCardView(kind: kind, plan: entry.plan, size: size, photo: entry.data.photo.contains(kind.rawValue) ? entry.photos[kind] ?? entry.photo : nil)
                // StandBy・色を抜いた表示では iOS がここを外す。写真は中身のほうに置いてあるので残る
                .containerBackground(for: .widget) { Ink.paper }
        }
    }
}

struct NextWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.next.rawValue, provider: FanProvider(kind: .next)) { FanWidgetView(kind: .next, entry: $0) }
            .configurationDisplayName("次の予定")
            .description("いちばん近い予定まで、あと何日")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular])
            .contentMarginsDisabled()
    }
}

struct DeadlineWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.deadline.rawValue, provider: FanProvider(kind: .deadline)) { FanWidgetView(kind: .deadline, entry: $0) }
            .configurationDisplayName("締切")
            .description("今日の締切を時刻の順に")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular])
            .contentMarginsDisabled()
    }
}

struct CalendarWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.calendar.rawValue, provider: FanProvider(kind: .calendar)) { FanWidgetView(kind: .calendar, entry: $0) }
            .configurationDisplayName("カレンダー")
            .description("今月の予定と締切")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
            .contentMarginsDisabled()
    }
}

struct MoneyWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.money.rawValue, provider: FanProvider(kind: .money)) { FanWidgetView(kind: .money, entry: $0) }
            .configurationDisplayName("今月の目安")
            .description("今月かかるお金の目安")
            .supportedFamilies([.systemSmall, .systemMedium])
            .contentMarginsDisabled()
    }
}

struct BoardWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.board.rawValue, provider: FanProvider(kind: .board)) { FanWidgetView(kind: .board, entry: $0) }
            .configurationDisplayName("ステッカーボード")
            .description("自分のステッカーと、これからの予定")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
            .contentMarginsDisabled()
    }
}
