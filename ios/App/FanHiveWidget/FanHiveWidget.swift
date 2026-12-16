import AppIntents
import SwiftUI
import WidgetKit

// iOS のホーム画面・ロック画面のウィジェット（3つ）。
// 予定と写真は、本体の FanWidget プラグイン（App/FanWidgetPlugin.swift）が App Group に置いた物を読むだけ。通信はしない。

@main
struct FanHiveWidgetBundle: WidgetBundle {
    var body: some Widget {
        NextWidget()
        FocusWidget()
        DeadlineWidget()
    }
}

struct FanEntry: TimelineEntry {
    let date: Date
    let data: PlanData
    let done: Set<String>
    let photo: WidgetPhoto?

    var card: Card { Card(plan: Plan(data: data, done: done, now: date), photo: photo) }

    static func load(at date: Date) -> FanEntry {
        guard let store = FanWidgetStore.shared() else { return FanEntry(date: date, data: PlanData(), done: [], photo: nil) }
        return FanEntry(date: date, data: PlanData(json: store.readData()), done: Set(store.readDone()),
                        photo: store.hasPhoto ? WidgetPhoto(source: .store(store)) : nil)
    }

    /// ウィジェットを選ぶ画面の見本。名前は架空
    static func sample(_ kind: FanWidgetKind, at date: Date) -> FanEntry {
        let today = PlanDay(date, planCalendar())
        func day(_ n: Int) -> PlanDay { today.adding(n, planCalendar()) }
        let plush = PlanItem(id: "s0", title: "ぬいぐるみ", kind: .release, day: day(kind == .focus ? 14 : 6))
        var items = [
            PlanItem(id: "s1", title: "アクリルスタンド 第2弾", kind: .deadline, day: day(4)),
            PlanItem(id: "s2", title: "描き下ろし缶バッジ", kind: .start, day: day(kind == .deadline ? 2 : 8)),
            plush,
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
        return FanEntry(date: kind == .deadline ? today.start(planCalendar()) : date, data: PlanData(items: items, focus: plush),
                        done: ["s3"], photo: WidgetPhoto(source: .sample))
    }
}

struct FanProvider: TimelineProvider {
    let kind: FanWidgetKind

    func placeholder(in context: Context) -> FanEntry { .sample(kind, at: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (FanEntry) -> Void) {
        let now = Date()
        let mine = FanEntry.load(at: now)
        // 選ぶ画面では、自分の予定（B は写真）があればそれを、無ければ見本を見せる
        let enough: Bool
        switch kind {
        case .next: enough = !mine.card.plan.open.isEmpty
        case .focus: enough = mine.photo != nil && mine.card.plan.focus != nil
        case .deadline: enough = mine.card.plan.nextDeadline != nil
        }
        completion(context.isPreview && !enough ? .sample(kind, at: now) : mine)
    }

    /// 0時と予定の時刻ごとに、先のぶんまで作っておく（アプリを開かなくても日付が変わる）。
    /// 写真入りを何枚も持つとメモリが足りなくなるので、8回ぶんまで。その次に変わる時刻になったら作り直す
    func getTimeline(in context: Context, completion: @escaping (Timeline<FanEntry>) -> Void) {
        let now = Date()
        let first = FanEntry.load(at: now)
        let changes = Plan.changes(data: first.data, after: now, countdown: kind == .next, limit: 8)
        let entries = [first] + changes.dropLast().map { FanEntry(date: $0, data: first.data, done: first.done, photo: first.photo) }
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
        // 押されたウィジェット（締切）は iOS が描き直す。重ねて頼まず、ほかの2つだけ頼む
        for kind in [FanWidgetKind.next, .focus] { WidgetCenter.shared.reloadTimelines(ofKind: kind.rawValue) }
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
        FanCardView(kind: kind, card: entry.card, size: size)
            // StandBy・色を抜いた表示では iOS がここを外す。写真は中身のほうに置いてあるので残る
            .containerBackground(for: .widget) { Ink.paper }
    }
}

struct NextWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.next.rawValue, provider: FanProvider(kind: .next)) { FanWidgetView(kind: .next, entry: $0) }
            .configurationDisplayName("次の予定")
            .description("いちばん近い予定まで、あと何日")
            .supportedFamilies([.systemSmall, .systemMedium])
            .contentMarginsDisabled()
    }
}

struct FocusWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FanWidgetKind.focus.rawValue, provider: FanProvider(kind: .focus)) { FanWidgetView(kind: .focus, entry: $0) }
            .configurationDisplayName("だんだん見える写真")
            .description("発売日が近づくほど、写真がはっきり")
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
