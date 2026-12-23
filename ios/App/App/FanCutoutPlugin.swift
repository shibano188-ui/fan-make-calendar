import Capacitor

/// 写真から物を切り抜く口（ステッカーを作る）。JS からは registerPlugin('FanCutout')。中身は FanCutout.swift。
///
/// 写真は端末の中だけで扱う。iOS 17 から（Vision の VNGenerateForegroundInstanceMaskRequest）。
/// 古い iOS でも登録はしておき、available が ok: false を返す（JS が「使えない」を見分けられるように）。
@objc(FanCutoutPlugin)
public class FanCutoutPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FanCutoutPlugin"
    public let jsName = "FanCutout"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cut", returnType: CAPPluginReturnPromise)
    ]

    /// 1枚ずつ、画面とは別の所で切る（大きな写真を並べて開かない）
    private let queue = DispatchQueue(label: "jp.llp.fanhive.cutout", qos: .userInitiated)
    /// 一度使えたら覚える。使えなかったときは覚えない（部品の準備ができれば使えるようになる）
    private var worked = false

    @objc func available(_ call: CAPPluginCall) {
        guard #available(iOS 17, *) else { call.resolve(["ok": false]); return }
        queue.async { [self] in
            if !worked { worked = FanCutout.probe() }
            call.resolve(["ok": worked])
        }
    }

    /// { base64, x?, y? } → { base64（PNG）, width, height }。x・y（0〜1、左上が原点）があれば、その場所の物だけ
    @objc func cut(_ call: CAPPluginCall) {
        guard #available(iOS 17, *) else { call.reject("この端末では使えません", "UNAVAILABLE"); return }
        guard let data = call.getString("base64").flatMap(FanWidgetPhoto.decodeBase64) else {
            call.reject("画像を読めません", "BAD_IMAGE"); return
        }
        var point: CGPoint?
        if let x = call.getDouble("x"), let y = call.getDouble("y"), x.isFinite, y.isFinite {
            point = CGPoint(x: min(max(x, 0), 1), y: min(max(y, 0), 1))
        }
        queue.async { [self] in
            autoreleasepool {
                do {
                    let result = try FanCutout.cut(data, point: point)
                    worked = true
                    call.resolve(["base64": result.png.base64EncodedString(), "width": result.width, "height": result.height])
                } catch FanCutoutError.noSubject {
                    call.reject("切り抜く物が見つかりません", "NO_SUBJECT")
                } catch FanCutoutError.badImage {
                    call.reject("画像を読めません", "BAD_IMAGE")
                } catch {
                    call.reject("この端末では切り抜けません", "UNAVAILABLE")
                }
            }
        }
    }
}
