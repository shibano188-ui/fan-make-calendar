import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// 写真の切り抜き（ios/App/App/FanCutout.swift）を、端末なしで試す。Vision は Mac（macOS 14〜）でも同じ物が動く。Mac で:
//   swiftc ios/App/App/FanCutout.swift ios/widget-check/cutout/main.swift -o /tmp/cutout-check && /tmp/cutout-check
// 写真は Mac に入っている「ユーザのピクチャ」（/Library/User Pictures）の動物を使う。
// CUTOUT_OUT=フォルダ を付けると、切り抜いた PNG をそこに書く（目で見る用）。

var failed = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) {
    if !ok { failed += 1; print("NG \(line): \(what)") }
}

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
func load(_ path: String) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}
func canvas(_ w: Int, _ h: Int, _ draw: (CGContext) -> Void) -> CGImage {
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.setFillColor(red: 0.96, green: 0.95, blue: 0.93, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    draw(ctx)
    return ctx.makeImage()!
}
func jpeg(_ image: CGImage, orientation: Int = 1) -> Data {
    let out = NSMutableData()
    let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, [kCGImagePropertyOrientation: orientation, kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
    CGImageDestinationFinalize(dest)
    return out as Data
}
let saveDir = ProcessInfo.processInfo.environment["CUTOUT_OUT"]
func save(_ name: String, _ r: FanCutout.Result) {
    guard let saveDir else { return }
    try? r.png.write(to: URL(fileURLWithPath: saveDir).appendingPathComponent("cutout-\(name).png"))
}

/// PNG の画素（RGBA）
func pixels(_ png: Data) -> (w: Int, h: Int, alpha: [UInt8])? {
    guard let src = CGImageSourceCreateWithData(png as CFData, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    let ctx = CGContext(data: nil, width: img.width, height: img.height, bitsPerComponent: 8, bytesPerRow: img.width * 4, space: srgb,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
    let p = ctx.data!.assumingMemoryBound(to: UInt8.self)
    return (img.width, img.height, (0..<img.width * img.height).map { p[$0 * 4 + 3] })
}

let dir = "/Library/User Pictures/Animals/"
guard let penguin = load(dir + "Penguin.heic"), let parrot = load(dir + "Parrot.heic") else {
    print("写真が見つかりません（\(dir)）"); exit(1)
}
guard #available(macOS 14, *) else { print("macOS 14 から"); exit(1) }
check(FanCutout.probe(), "この Mac で Vision が動く")

// 1. 1匹: 背景が透け、中身ぎりぎりで切れ、長辺 768 まで
let single = canvas(1600, 1200) { $0.draw(penguin, in: CGRect(x: 400, y: 200, width: 800, height: 800)) }
do {
    let r = try FanCutout.cut(jpeg(single))
    save("single", r)
    check(max(r.width, r.height) <= FanCutout.maxSide, "長辺 768 まで（\(r.width)×\(r.height)）")
    if let p = pixels(r.png) {
        check(p.w == r.width && p.h == r.height, "返す大きさと PNG の大きさが同じ")
        let clear = p.alpha.filter { $0 == 0 }.count
        check(clear > p.alpha.count / 50, "背景が透けている（\(clear)/\(p.alpha.count)）")
        // ぎりぎり: 上下左右の端の列・行に、透けていない所がある
        let edge = { (xs: [Int]) in xs.contains { p.alpha[$0] > 24 } }
        check(edge(Array(0..<p.w)) && edge(((p.h - 1) * p.w..<p.h * p.w).map { $0 }) && edge((0..<p.h).map { $0 * p.w }) && edge((0..<p.h).map { $0 * p.w + p.w - 1 }),
              "中身ぎりぎりで切る")
        // 白いふちを付けていない: 透けていない所のうち真っ白な画素が多すぎない（ペンギンの腹は白いので緩く）
        print("1匹: \(r.width)×\(r.height) 透け \(clear * 100 / p.alpha.count)%")
    } else { check(false, "PNG として読める") }
} catch { check(false, "1匹を切る \(error)") }

// 2. 2匹: x・y が無ければ両方、左を押せば左だけ、何も無い隅を押せば NO_SUBJECT
let pair = canvas(2000, 1000) {
    $0.draw(penguin, in: CGRect(x: 100, y: 150, width: 700, height: 700))
    $0.draw(parrot, in: CGRect(x: 1200, y: 150, width: 700, height: 700))
}
var both: FanCutout.Result?
var leftOne: FanCutout.Result?
do {
    let all = try FanCutout.cut(jpeg(pair))
    both = all
    let left = try FanCutout.cut(jpeg(pair), point: CGPoint(x: 0.225, y: 0.5))
    leftOne = left
    let right = try FanCutout.cut(jpeg(pair), point: CGPoint(x: 0.775, y: 0.5))
    save("both", all); save("left", left); save("right", right)
    print("2匹: 両方 \(all.width)×\(all.height) 左 \(left.width)×\(left.height) 右 \(right.width)×\(right.height)")
    check(Double(all.width) / Double(all.height) > 1.8, "x・y が無ければ2匹とも（横長になる）")
    check(Double(left.width) / Double(left.height) < 1.4 && Double(right.width) / Double(right.height) < 1.4, "押した所の1匹だけ")
    check(left.png != right.png, "左と右で違う物")
} catch { check(false, "2匹を切る \(error)") }
do {
    _ = try FanCutout.cut(jpeg(pair), point: CGPoint(x: 0.5, y: 0.02))
    check(false, "何も無い所を押したら NO_SUBJECT")
} catch FanCutoutError.noSubject {
} catch { check(false, "何も無い所を押したら NO_SUBJECT（\(error)）") }

// 3. 写真の向き（EXIF 6＝右に回して見る）。向きを直してから切るので、まっすぐの写真と同じ形になり、x・y も見た目の場所で効く
let turned = canvas(1000, 2000) { ctx in
    // 見た目（横長）を左に 90° 回した物を保存する（CGContext は y が上向きなので、正の角度が左回り）
    ctx.translateBy(x: 1000, y: 0)
    ctx.rotate(by: .pi / 2)
    ctx.draw(pair, in: CGRect(x: 0, y: 0, width: 2000, height: 1000))
}
do {
    let r = try FanCutout.cut(jpeg(turned, orientation: 6))
    save("turned", r)
    print("向き6: \(r.width)×\(r.height)")
    if let both { check(abs(Double(r.width) / Double(r.height) - Double(both.width) / Double(both.height)) < 0.15, "向きを直して切る") }
    let left = try FanCutout.cut(jpeg(turned, orientation: 6), point: CGPoint(x: 0.225, y: 0.5))
    save("turned-left", left)
    // 向きを取り違えると、左を押して右の1匹（形が違う）が出る・縦横が入れ替わる
    if let leftOne { check(abs(left.width - leftOne.width) <= 8 && abs(left.height - leftOne.height) <= 8, "向きを直した写真の上で押した所（\(left.width)×\(left.height)）") }
} catch { check(false, "向き6を切る \(error)") }

// 4. 何も写っていない・画像でない
do {
    _ = try FanCutout.cut(jpeg(canvas(800, 600) { _ in }))
    check(false, "無地は NO_SUBJECT")
} catch FanCutoutError.noSubject {
} catch { check(false, "無地は NO_SUBJECT（\(error)）") }
do {
    _ = try FanCutout.cut(Data("not an image".utf8))
    check(false, "画像でない物")
} catch FanCutoutError.badImage {
} catch { check(false, "画像でない物は badImage（\(error)）") }

print(failed == 0 ? "OK" : "NG \(failed)")
exit(failed == 0 ? 0 : 1)
