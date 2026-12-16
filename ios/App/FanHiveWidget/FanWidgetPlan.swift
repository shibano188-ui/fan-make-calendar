import Foundation

// 予定の読み取りと、「今日から見て何を出すか」の計算。画面の部品は使わない（日付だけを小さく試せるように）。

enum PlanKind: String {
    case deadline, start, release, event, birthday
    /// このアプリの版が知らない種類。言葉なしで出す
    case other

    /// 同じ日・同じ時刻のときの順番
    var order: Int {
        switch self {
        case .deadline: return 0
        case .start: return 1
        case .release: return 2
        case .event: return 3
        case .birthday: return 4
        case .other: return 5
        }
    }
    /// 名前の後ろに付ける言葉。誕生日は名前が「ミオの誕生日」の形で来るので付けない
    var word: String? {
        switch self {
        case .deadline: return "締切"
        case .start: return "受付開始"
        case .release: return "発売"
        case .event: return "開催"
        case .birthday, .other: return nil
        }
    }
}

/// 端末の時間帯の暦。和暦などに設定している端末でも西暦で数える
func planCalendar(_ zone: TimeZone = .current) -> Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar
}

struct PlanDay: Comparable, Hashable {
    let year: Int, month: Int, day: Int

    init(year: Int, month: Int, day: Int) { self.year = year; self.month = month; self.day = day }

    /// "2026-12-20"（後ろに時刻が付いていても日付だけ読む）
    init?(_ text: String) {
        let parts = text.prefix(10).split(separator: "-").map { Int($0) }
        guard parts.count == 3, let y = parts[0], let m = parts[1], let d = parts[2], (1...12).contains(m), (1...31).contains(d) else { return nil }
        self.init(year: y, month: m, day: d)
    }

    init(_ date: Date, _ calendar: Calendar) {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        self.init(year: c.year!, month: c.month!, day: c.day!)
    }

    static func < (a: PlanDay, b: PlanDay) -> Bool { (a.year, a.month, a.day) < (b.year, b.month, b.day) }

    func start(_ calendar: Calendar) -> Date {
        calendar.startOfDay(for: calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) ?? .distantPast)
    }
    func adding(_ days: Int, _ calendar: Calendar) -> PlanDay {
        PlanDay(calendar.date(byAdding: .day, value: days, to: start(calendar)) ?? start(calendar), calendar)
    }
    /// この日から other までの日数（過ぎていれば負）
    func days(to other: PlanDay, _ calendar: Calendar) -> Int {
        calendar.dateComponents([.day], from: start(calendar), to: other.start(calendar)).day ?? 0
    }
    var label: String { "\(month)/\(day)" }
}

struct PlanTime: Comparable, Hashable {
    let hour: Int, minute: Int

    init(hour: Int, minute: Int) { self.hour = hour; self.minute = minute }

    init?(_ text: String) {
        let parts = text.split(separator: ":").map { Int($0) }
        guard parts.count >= 2, let h = parts[0], let m = parts[1], (0...24).contains(h), (0...59).contains(m) else { return nil }
        self.init(hour: h, minute: m)
    }

    static func < (a: PlanTime, b: PlanTime) -> Bool { (a.hour, a.minute) < (b.hour, b.minute) }
    var label: String { String(format: "%d:%02d", hour, minute) }
}

struct PlanItem: Hashable {
    let id: String
    let title: String
    let color: String?
    let kind: PlanKind
    let day: PlanDay
    let time: PlanTime?

    init(id: String, title: String, color: String? = nil, kind: PlanKind, day: PlanDay, time: PlanTime? = nil) {
        self.id = id; self.title = title; self.color = color; self.kind = kind; self.day = day; self.time = time
    }

    /// 足りない物がある予定は捨てる（1件のせいで全部が出なくならないように）
    init?(_ json: Any?) {
        guard let o = json as? [String: Any],
              let id = o["id"] as? String, !id.isEmpty,
              let title = o["title"] as? String,
              let day = (o["date"] as? String).flatMap({ PlanDay($0) }) else { return nil }
        let kind = (o["kind"] as? String).flatMap(PlanKind.init(rawValue:)) ?? .other
        let oneLine = title.split(whereSeparator: \.isNewline).joined(separator: " ")
        self.init(id: id, title: oneLine, color: o["color"] as? String, kind: kind, day: day,
                  time: (o["time"] as? String).flatMap { PlanTime($0) })
    }

    func moment(_ calendar: Calendar) -> Date? {
        guard let time else { return nil }
        if time.hour == 24 { return day.adding(1, calendar).start(calendar) }
        return calendar.date(bySettingHour: time.hour, minute: time.minute, second: 0, of: day.start(calendar))
    }

    /// 前の日の予定と、今日でも時刻が来た予定は「過ぎた」
    func isPast(at now: Date, _ calendar: Calendar) -> Bool {
        if let moment = moment(calendar) { return moment <= now }
        return day < PlanDay(now, calendar)
    }

    /// 日 → 時刻のある物が先 → 時刻 → 締切・受付開始・発売・開催・誕生日
    static func isBefore(_ a: PlanItem, _ b: PlanItem) -> Bool {
        if a.day != b.day { return a.day < b.day }
        switch (a.time, b.time) {
        case let (x?, y?) where x != y: return x < y
        case (_?, nil): return true
        case (nil, _?): return false
        default: return a.kind.order < b.kind.order
        }
    }
}

struct PlanData {
    var items: [PlanItem] = []
    var focus: PlanItem?

    init(items: [PlanItem] = [], focus: PlanItem? = nil) {
        // 同じ並びの中では、渡された順のまま
        self.items = items.enumerated().sorted {
            if PlanItem.isBefore($0.element, $1.element) { return true }
            if PlanItem.isBefore($1.element, $0.element) { return false }
            return $0.offset < $1.offset
        }.map(\.element)
        self.focus = focus
    }

    /// 読めないデータは「予定なし」と同じ
    init(json: Data?) {
        guard let json, let root = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any] else { self.init(); return }
        self.init(items: (root["items"] as? [Any] ?? []).compactMap { PlanItem($0) }, focus: PlanItem(root["focus"]))
    }
}

/// ある時刻に見たときの中身
struct Plan {
    let data: PlanData
    let done: Set<String>
    let now: Date
    let calendar: Calendar

    init(data: PlanData, done: Set<String> = [], now: Date, calendar: Calendar = planCalendar()) {
        self.data = data; self.done = done; self.now = now; self.calendar = calendar
    }

    var today: PlanDay { PlanDay(now, calendar) }
    func days(to day: PlanDay) -> Int { today.days(to: day, calendar) }
    func isDone(_ item: PlanItem) -> Bool { item.kind == .deadline && done.contains(item.id) }

    /// まだ来ていない予定
    var upcoming: [PlanItem] { data.items.filter { !$0.isPast(at: now, calendar) } }
    /// 済にした締切も除いた、これからの予定（A と「次の締切」）
    var open: [PlanItem] { upcoming.filter { !isDone($0) } }
    var nextDeadline: PlanItem? { open.first { $0.kind == .deadline } }

    /// 今日が締切（済も入る）
    var todayDeadlines: [PlanItem] { upcoming.filter { $0.kind == .deadline && $0.day == today } }
    /// 今日より後の締切
    var laterDeadlines: [PlanItem] { open.filter { $0.kind == .deadline && $0.day > today } }

    /// 中サイズに出す3件。上から済にしていくと次の予定が繰り上がる。
    /// 最後に済にした1件は残す（押し間違いを戻せるように）
    var todayRows: [PlanItem] {
        let all = todayDeadlines
        guard all.count > 3 else { return all }
        let firstOpen = all.firstIndex { !isDone($0) } ?? all.count
        let from = min(max(firstOpen - 1, 0), all.count - 3)
        return Array(all[from..<from + 3])
    }

    /// 今日から7日（大サイズ）
    var week: [PlanDay] { (0..<7).map { today.adding($0, calendar) } }
    var weekItems: [PlanItem] {
        let last = today.adding(6, calendar)
        return upcoming.filter { $0.day <= last }
    }
    func weekday(_ day: PlanDay) -> String {
        ["日", "月", "火", "水", "木", "金", "土"][calendar.component(.weekday, from: day.start(calendar)) - 1]
    }

    /// B の予定。選んでいなければ、いちばん近い発売・開催・誕生日
    var focus: PlanItem? { data.focus ?? upcoming.first { [.release, .event, .birthday].contains($0.kind) } }

    /// 写真の粗さ。nil は元の写真
    static func grid(daysLeft: Int) -> Int? {
        switch daysLeft {
        case ...0: return nil
        case 1: return 48
        case 2...3: return 32
        case 4...7: return 24
        case 8...14: return 16
        case 15...29: return 12
        default: return 8
        }
    }
    /// ロック画面の点（64個）。30日前から1日ずつ増えて、当日に全部つく
    static func dots(daysLeft: Int) -> Int {
        let left = min(max(daysLeft, 0), 30)
        return Int((64 * Double(30 - left) / 30).rounded())
    }

    /// 秒読みにする時間（1時間前から0分まで）
    func countdown(_ item: PlanItem) -> ClosedRange<Date>? {
        guard let moment = item.moment(calendar), now < moment, moment.timeIntervalSince(now) <= 3600 else { return nil }
        return now...moment
    }

    /// 表示が変わる時刻を近い順に limit 件。0時と、予定の時刻（countdown なら1時間前も）
    static func changes(data: PlanData, after now: Date, countdown: Bool, limit: Int, calendar: Calendar = planCalendar()) -> [Date] {
        let today = PlanDay(now, calendar)
        var dates = Set((1...limit).map { today.adding($0, calendar).start(calendar) })
        for item in data.items {
            guard let moment = item.moment(calendar) else { continue }
            dates.insert(moment)
            if countdown { dates.insert(moment.addingTimeInterval(-3600)) }
        }
        return Array(dates.filter { $0 > now }.sorted().prefix(limit))
    }
}

func fanWidgetURL(_ item: PlanItem?) -> URL {
    var path = "/saved"
    if let item { path = "/item/" + item.id }
    var parts = URLComponents()
    parts.scheme = "fanhive"
    parts.host = "open"
    parts.queryItems = [URLQueryItem(name: "path", value: path)]
    return parts.url ?? URL(string: "fanhive://open?path=/saved")!
}
