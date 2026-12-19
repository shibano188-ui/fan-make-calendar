import Foundation
import ImageIO
import UniformTypeIdentifiers

// ウィジェットの計算（FanWidgetPlan.swift）と写真・ボードの絵の受け取り（FanWidgetStore.swift）を、端末なしで試す。Mac で:
//   swiftc ios/App/FanHiveWidget/FanWidgetPlan.swift ios/App/FanHiveWidget/FanWidgetStore.swift ios/widget-check/main.swift -o /tmp/widget-check && /tmp/widget-check

var failed = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) {
    if !ok { failed += 1; print("NG \(line): \(what)") }
}

let tokyo = TimeZone(identifier: "Asia/Tokyo")!
let cal = planCalendar(tokyo)
func at(_ text: String) -> Date {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = tokyo; f.dateFormat = "yyyy-MM-dd HH:mm"
    return f.date(from: text)!
}
func plan(_ data: PlanData, _ now: String) -> Plan { Plan(data: data, now: at(now), calendar: cal) }

// 月の表: 1900〜2100年のすべての月を、Foundation の暦と突き合わせる
for y in 1900...2100 {
    for m in 1...12 {
        let month = PlanMonth(year: y, month: m)
        let first = cal.date(from: DateComponents(year: y, month: m, day: 1, hour: 12))!
        check(month.days == cal.range(of: .day, in: .month, for: first)!.count, "\(y)-\(m) の日数")
        check(month.lead == cal.component(.weekday, from: first) - 1, "\(y)-\(m) の1日の曜日")
        let cells = month.cells
        check(cells.count == month.weeks * 7 && (4...6).contains(month.weeks), "\(y)-\(m) のマスの数")
        check(cells.compactMap { $0 }.count == month.days && cells[month.lead]?.day == 1, "\(y)-\(m) のマスの並び")
    }
}
check(PlanMonth(year: 2026, month: 12).lead == 2, "2026年12月1日は火曜")
check(PlanMonth(year: 2026, month: 2).weeks == 4, "2026年2月は4行")
check(PlanMonth(year: 2026, month: 8).weeks == 6, "2026年8月は6行")
check(PlanMonth(year: 2028, month: 2).days == 29 && PlanMonth(year: 2100, month: 2).days == 28 && PlanMonth(year: 2000, month: 2).days == 29, "うるう年")

// 月の足し引き・年またぎ
check(PlanMonth(year: 2026, month: 12).adding(1) == PlanMonth(year: 2027, month: 1), "12月の次は翌年1月")
check(PlanMonth(year: 2027, month: 1).adding(-1) == PlanMonth(year: 2026, month: 12), "1月の前は前の年の12月")
check(PlanMonth(year: 2026, month: 11).adding(14) == PlanMonth(year: 2028, month: 1), "14か月先")
check(PlanMonth("2027-01") == PlanMonth(year: 2027, month: 1) && PlanMonth("2027-13") == nil && PlanMonth("x") == nil, "ym を読む")

// データを読む
let json = """
{"v":1,"items":[{"id":"a","title":"アクスタ","work":null,"color":null,"kind":"deadline","date":"2026-12-20","time":"23:59"},{"id":"b","title":"缶バッジ","kind":"release","date":"2027-01-05","time":null},{"title":"id なし","kind":"event","date":"2026-12-21"}],
 "marks":{"2026-12-01":[1,0],"2026-12-20":[2,3],"2027-01-05":[0,1],"2028-02-29":[1,1],"bad":[1,1],"2026-12-02":[0,0],"2026-12-03":"x","2026-12-04":[1.0,"2"]},
 "money":[{"ym":"2026-12","yen":12400,"open":true,"count":6,"unpriced":2,"sum":[4800,7600,0]},{"ym":"2027-01","yen":1234567.0,"open":false,"count":1,"unpriced":0,"sum":[0,1234567]},{"ym":"bad","yen":1}],"photo":["next","calendar",3]}
""".data(using: .utf8)!
let written = at("2026-12-17 18:00")
let data = PlanData(json: json, written: written)
check(data.items.map(\.id) == ["a", "b"], "読めない予定は捨てる")
check(data.marks.count == 5, "読めない日・0件の日は捨てる（\(data.marks.count)）")
check(data.marks[PlanDay(year: 2026, month: 12, day: 4)] == PlanMark(deadline: 1, other: 2), "数は Double でも文字でも読む")
check(data.marks[PlanDay(year: 2028, month: 2, day: 29)] == PlanMark(deadline: 1, other: 1), "2/29 の点")
check(data.money?.count == 2, "読めない月は捨てる")
check(data.photo == ["next", "calendar"], "写真を敷く種類")
check(data.money?[1].sum == [0, 1234567, 0], "sum が足りなければ 0")
check(planInt(true) == nil && planInt(1) == 1 && planInt(0) == 0, "true は数にしない")

// 今月の目安の選び方
var p = plan(data, "2026-12-17 18:00")
check(p.month == PlanMonth(year: 2026, month: 12), "今月")
check(p.money?.label == "¥12,400〜" && p.money?.count == 6 && p.money?.unpriced == 2, "12月の目安")
check(p.money?.parts.map(\.word) == ["締切", "発売"], "0円の行は出さない")
check(p.mark(PlanDay(year: 2026, month: 12, day: 20)) == PlanMark(deadline: 2, other: 3) && p.mark(PlanDay(year: 2026, month: 12, day: 21)) == .none, "点")
p = plan(data, "2026-12-31 23:59")
check(p.month.month == 12, "大みそかはまだ12月")
p = plan(data, "2027-01-01 00:00")
check(p.month == PlanMonth(year: 2027, month: 1) && p.money?.label == "¥1,234,567", "0時に1月へ")
p = plan(data, "2027-02-28 23:59")
check(p.moneyKnown && p.money == nil, "2月は渡した3か月の中。目安の行が無い＝値段のある予定は無い")
p = plan(data, "2027-03-01 00:00")
check(!p.moneyKnown && p.money == nil, "3月は渡した3か月の外＝分からない")
p = plan(data, "2026-11-30 12:00")
check(!p.moneyKnown, "書いた月より前（時計を戻した）は分からない")
check(plan(PlanData(json: json), "2030-01-01 00:00").moneyKnown, "書いた時刻が分からなければ、あるものを信じる")

// 古いデータ・壊れたデータ
let old = PlanData(json: #"{"v":1,"items":[{"id":"a","title":"x","kind":"release","date":"2026-12-20"}],"focus":null}"#.data(using: .utf8), written: written)
check(old.items.count == 1 && old.marks.isEmpty && old.money == nil && old.photo.isEmpty, "marks・money の無い古いデータ")
check(!plan(old, "2026-12-17 18:00").moneyKnown, "money が無ければ分からない")
for broken in ["", "[]", "null", "{", #"{"items":5,"marks":[],"money":{}}"#] {
    let d = PlanData(json: broken.data(using: .utf8))
    check(d.items.isEmpty && d.marks.isEmpty && d.money == nil, "壊れたデータ \(broken)")
}
check(PlanData(json: nil).items.isEmpty, "データ無し")

// 金額の書き方
check(PlanMoney.yen(0) == "¥0" && PlanMoney.yen(999) == "¥999" && PlanMoney.yen(1000) == "¥1,000" && PlanMoney.yen(1234567) == "¥1,234,567", "¥ の書き方")
check(PlanMoney(month: PlanMonth(year: 2026, month: 12), yen: -5, count: -1).yen == 0, "負の数は 0")

// 月が変わる時刻（0時）に描き直す
let changes = Plan.changes(data: data, after: at("2026-12-31 10:00"), countdown: false, limit: 8, calendar: cal)
check(changes.contains(at("2027-01-01 00:00")), "1月1日 0時に描き直す")
check(changes.first == at("2027-01-01 00:00") || changes.first! < at("2027-01-01 00:00"), "近い順")

// 背景の写真: 縦横比を保って長辺 1200px まで。切れた JPEG・画像でない物は受け取らない
func jpeg(_ w: Int, _ h: Int) -> Data {
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.setFillColor(red: 0.9, green: 0.5, blue: 0.2, alpha: 1); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    let out = NSMutableData()
    let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); CGImageDestinationFinalize(dest)
    return out as Data
}
func size(_ data: Data) -> (Int, Int)? {
    guard let src = CGImageSourceCreateWithData(data as CFData, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    return (img.width, img.height)
}
let big = try? FanWidgetPhoto.normalize(jpeg(2400, 1600), maxSide: 1200)
check(big.flatMap(size).map { $0 == (1200, 800) } ?? false, "長辺 1200 に縮め、縦横比はそのまま")
let small = try? FanWidgetPhoto.normalize(jpeg(300, 500), maxSide: 1200)
check(small.flatMap(size).map { $0 == (300, 500) } ?? false, "小さい写真は大きくしない")
let whole = jpeg(800, 600)
check((try? FanWidgetPhoto.normalize(whole.prefix(whole.count / 2), maxSide: 1200)) == nil, "途中で切れた JPEG")
check((try? FanWidgetPhoto.normalize(Data("not an image".utf8), maxSide: 1200)) == nil, "画像でない物")
let dir = FileManager.default.temporaryDirectory.appendingPathComponent("widget-check-\(getpid())")
let store = FanWidgetStore(dir: dir)
try? store.writePhoto(jpeg(1600, 1600))
check(store.hasPhoto, "写真を保存")
check(FanWidgetPhoto.load(store.photoURL, fill: CGSize(width: 510, height: 240)).map { $0.width == 510 && $0.height == 510 } ?? false, "枠を埋める大きさだけ読む")
store.clearPhoto()
check(!store.hasPhoto, "写真を消す")

// ステッカーのボード: 3枚そろって入れ替わる。1枚でも壊れていたら何も書かず、前の3枚が残る
check(PlanData(json: json).board == .plan, "board が無ければ plan")
check(PlanData(json: #"{"items":[],"board":{"mode":"stk"}}"#.data(using: .utf8)).board == .stk, "board.mode を読む")
check(PlanData(json: #"{"items":[],"board":{"mode":"xx"}}"#.data(using: .utf8)).board == .plan, "知らない mode は plan")
check(PlanData(json: #"{"items":[],"board":"stk"}"#.data(using: .utf8)).board == .plan, "形の違う board は plan")
check(FanWidgetKind(rawValue: "board") != nil, "WidgetKind に board")
func boardSet() -> [FanWidgetStore.Board: Data] {
    Dictionary(uniqueKeysWithValues: FanWidgetStore.Board.allCases.map { ($0, jpeg($0.pixels.width, $0.pixels.height)) })
}
let first = boardSet()
check(!store.hasBoard, "はじめはボードが無い")
do { try store.writeBoard(first) } catch { check(false, "ボードを保存 \(error)") }
check(store.hasBoard, "3枚そろってボードがある")
check(FanWidgetStore.Board.allCases.allSatisfy { (try? Data(contentsOf: store.boardURL($0))) == first[$0] }, "枠の大きさの JPEG は縮め直さずそのまま持つ")
var broken = boardSet()
broken[.M] = broken[.M]!.prefix(broken[.M]!.count / 2)
check((try? store.writeBoard(broken)) == nil, "1枚が切れた JPEG なら投げる")
var missing = boardSet()
missing[.L] = nil
check((try? store.writeBoard(missing)) == nil, "1枚足りなければ投げる")
var notImage = boardSet()
notImage[.S] = Data("not an image".utf8)
check((try? store.writeBoard(notImage)) == nil, "画像でない物なら投げる")
check(store.hasBoard && FanWidgetStore.Board.allCases.allSatisfy { (try? Data(contentsOf: store.boardURL($0))) == first[$0] }, "失敗しても前の3枚が残る")
check(((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).allSatisfy { !$0.contains(".new.") }, "書きかけのファイルを残さない")
var huge = boardSet()
huge[.L] = jpeg(3000, 3000)
try? store.writeBoard(huge)
check((try? Data(contentsOf: store.boardURL(.L))).flatMap(size).map { $0 == (1200, 1200) } ?? false, "大きすぎる絵は長辺 1200 に縮める")
check(FanWidgetPhoto.load(store.boardURL(.M), fill: CGSize(width: 507, height: 237)).map { $0.width == 507 } ?? false, "ボードの絵も枠に要る大きさだけ読む")
store.clearBoard()
check(!store.hasBoard, "ボードを消す")

// JS から来る base64（data: が付いていても読む）
let raw = jpeg(10, 10)
check(FanWidgetPhoto.decodeBase64(raw.base64EncodedString()) == raw, "base64")
check(FanWidgetPhoto.decodeBase64("data:image/jpeg;base64," + raw.base64EncodedString()) == raw, "data: の付いた base64")
check(FanWidgetPhoto.decodeBase64("") == nil && FanWidgetPhoto.decodeBase64("data:image/jpeg;base64,") == nil, "空の base64")
try? FileManager.default.removeItem(at: dir)

print(failed == 0 ? "OK" : "NG \(failed)")
exit(failed == 0 ? 0 : 1)
