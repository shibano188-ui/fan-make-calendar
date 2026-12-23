import Foundation

// 予定の読み取りと、「今日から見て何を出すか」の計算。画面の部品は使わない（端末なしで試せるように。ios/widget-check）。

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

/// カレンダーの点。その日の [締切の数, ほかの予定の数]
struct PlanMark: Hashable {
    let deadline: Int, other: Int
    init(deadline: Int, other: Int) { self.deadline = deadline; self.other = other }
    static let none = PlanMark(deadline: 0, other: 0)
}

/// 1か月。暦の計算は Calendar を使わずに数える（端末の設定に左右されない・端末なしで試せる）
struct PlanMonth: Comparable, Hashable {
    let year: Int, month: Int

    init(year: Int, month: Int) {
        // 13月 → 翌年の1月、0月 → 前の年の12月
        let m = year * 12 + month - 1
        self.year = Int((Double(m) / 12).rounded(.down)); self.month = m - self.year * 12 + 1
    }
    init(_ day: PlanDay) { self.init(year: day.year, month: day.month) }
    /// "2026-12"（後ろに日が付いていても月だけ読む）
    init?(_ text: String) {
        let parts = text.prefix(7).split(separator: "-").map { Int($0) }
        guard parts.count == 2, let y = parts[0], let m = parts[1], (1...12).contains(m) else { return nil }
        self.init(year: y, month: m)
    }

    static func < (a: PlanMonth, b: PlanMonth) -> Bool { (a.year, a.month) < (b.year, b.month) }
    func adding(_ months: Int) -> PlanMonth { PlanMonth(year: year, month: month + months) }

    static func isLeap(_ year: Int) -> Bool { year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) }
    var days: Int {
        switch month {
        case 2: return Self.isLeap(year) ? 29 : 28
        case 4, 6, 9, 11: return 30
        default: return 31
        }
    }
    /// 1日の曜日（0＝日曜）。日曜始まりの表で、1日の前に空ける数
    var lead: Int {
        let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
        let y = month < 3 ? year - 1 : year
        let w = (y + y / 4 - y / 100 + y / 400 + t[month - 1] + 1) % 7
        return w < 0 ? w + 7 : w
    }
    /// 表の行の数（4〜6）
    var weeks: Int { (lead + days + 6) / 7 }
    /// 表のマス。前後の空きは nil
    var cells: [PlanDay?] {
        (0..<weeks * 7).map { i in
            let d = i - lead + 1
            return (1...days).contains(d) ? PlanDay(year: year, month: month, day: d) : nil
        }
    }
}

/// 月ごとの目安。sum は [締切, 発売, 開催] の円
struct PlanMoney: Hashable {
    let month: PlanMonth
    let yen: Int
    /// 値段に幅がある（「〜」を付ける）
    let open: Bool
    let count: Int
    let unpriced: Int
    let sum: [Int]

    init(month: PlanMonth, yen: Int, open: Bool = false, count: Int, unpriced: Int = 0, sum: [Int] = [0, 0, 0]) {
        self.month = month; self.yen = max(yen, 0); self.open = open; self.count = max(count, 0); self.unpriced = max(unpriced, 0)
        self.sum = (0..<3).map { $0 < sum.count ? max(sum[$0], 0) : 0 }
    }

    init?(_ json: Any?) {
        guard let o = json as? [String: Any], let month = (o["ym"] as? String).flatMap({ PlanMonth($0) }),
              let yen = planInt(o["yen"]) else { return nil }
        self.init(month: month, yen: yen, open: o["open"] as? Bool ?? false, count: planInt(o["count"]) ?? 0,
                  unpriced: planInt(o["unpriced"]) ?? 0, sum: (o["sum"] as? [Any] ?? []).map { planInt($0) ?? 0 })
    }

    /// 内訳。0円の行は出さない
    var parts: [(word: String, yen: Int)] {
        zip(["締切", "発売", "開催"], sum).filter { $0.1 > 0 }.map { (word: $0.0, yen: $0.1) }
    }
    var label: String { Self.yen(yen) + (open ? "〜" : "") }

    /// ¥1,234,567（端末の地域の設定によらず、3桁ごとにカンマ）
    static func yen(_ n: Int) -> String {
        var digits = String(abs(n))
        var out = ""
        while digits.count > 3 {
            out = "," + digits.suffix(3) + out
            digits.removeLast(3)
        }
        return (n < 0 ? "-¥" : "¥") + digits + out
    }
}

/// JSON の数（Double で来ても、文字で来ても読む）
func planInt(_ value: Any?) -> Int? {
    // JSON の true・false も NSNumber で来る（`is Bool` だと 0 と 1 まで true になるので型で見る）
    if let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() { return nil }
    if let n = value as? NSNumber, n.doubleValue.isFinite, abs(n.doubleValue) < 1e15 { return Int(n.doubleValue.rounded()) }
    if let s = value as? String, let d = Double(s), d.isFinite, abs(d) < 1e15 { return Int(d.rounded()) }
    return nil
}

/// ステッカーのボードで、何を大きく見せるか。plan＝予定の札を大きく、stk＝ステッカーを大きく（札は小さく隅に）
enum BoardMode: String {
    case plan, stk
}

/// アプリは今月から3か月ぶんの点と目安を渡す。渡した日から数えて、この数の月までが分かる
let planMonthsAhead = 3

struct PlanData {
    var items: [PlanItem] = []
    var marks: [PlanDay: PlanMark] = [:]
    /// 古いアプリが書いたデータには無い（nil）。「目安が無い」と「分からない」を分けるため
    var money: [PlanMoney]?
    /// アプリがデータを書いた時刻。分からなければ nil
    var written: Date?
    /// 写真を背景に敷くウィジェットの種類（"next"・"deadline"・"calendar"・"money"）
    var photo: Set<String> = []
    /// ステッカーのボードの札の大きさ。無ければ plan
    var board: BoardMode = .plan

    init(items: [PlanItem] = [], marks: [PlanDay: PlanMark] = [:], money: [PlanMoney]? = nil, written: Date? = nil, photo: Set<String> = [],
         board: BoardMode = .plan) {
        // 同じ並びの中では、渡された順のまま
        self.items = items.enumerated().sorted {
            if PlanItem.isBefore($0.element, $1.element) { return true }
            if PlanItem.isBefore($1.element, $0.element) { return false }
            return $0.offset < $1.offset
        }.map(\.element)
        self.marks = marks; self.money = money; self.written = written; self.photo = photo; self.board = board
    }

    /// 読めないデータは「予定なし」と同じ。読めない1件・1日は捨てる
    init(json: Data?, written: Date? = nil) {
        guard let json, let root = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any] else { self.init(); return }
        var marks: [PlanDay: PlanMark] = [:]
        for (key, value) in root["marks"] as? [String: Any] ?? [:] {
            guard let day = PlanDay(key), let pair = value as? [Any], pair.count >= 2 else { continue }
            let mark = PlanMark(deadline: max(planInt(pair[0]) ?? 0, 0), other: max(planInt(pair[1]) ?? 0, 0))
            if mark != .none { marks[day] = mark }
        }
        self.init(items: (root["items"] as? [Any] ?? []).compactMap { PlanItem($0) }, marks: marks,
                  money: (root["money"] as? [Any])?.compactMap { PlanMoney($0) }, written: written,
                  photo: Set((root["photo"] as? [Any] ?? []).compactMap { $0 as? String }),
                  board: ((root["board"] as? [String: Any])?["mode"] as? String).flatMap(BoardMode.init(rawValue:)) ?? .plan)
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
    /// 済にした締切も除いた、これからの予定（次の予定・カレンダーの一覧・「次の締切」）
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

    // カレンダー

    /// 表に出す月。0時の描き直しで、月が変われば次の月になる
    var month: PlanMonth { PlanMonth(today) }
    func mark(_ day: PlanDay) -> PlanMark { data.marks[day] ?? .none }

    // 今月の目安

    /// 今の月の目安を、アプリが知っている（渡したデータの3か月の中）
    var moneyKnown: Bool {
        guard data.money != nil else { return false }
        guard let written = data.written else { return true }
        let from = PlanMonth(PlanDay(written, calendar))
        return from <= month && month < from.adding(planMonthsAhead)
    }
    /// 今の月の目安。値段のある予定が無い月は nil（moneyKnown と合わせて見る）
    var money: PlanMoney? { moneyKnown ? data.money?.first { $0.month == month } : nil }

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
    fanWidgetURL(path: item.map { "/item/" + $0.id } ?? "/saved")
}

/// アプリの中の場所（"/stickers" など）を開く
func fanWidgetURL(path: String) -> URL {
    var parts = URLComponents()
    parts.scheme = "fanhive"
    parts.host = "open"
    parts.queryItems = [URLQueryItem(name: "path", value: path)]
    return parts.url ?? URL(string: "fanhive://open?path=/saved")!
}
