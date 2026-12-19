import Capacitor
import WidgetKit

/// ホーム画面のウィジェットに、予定と背景の写真・ステッカーのボードの絵を渡す口。JS からは registerPlugin('FanWidget')。
///
/// 置き場所は App Group（FanWidgetStore）。使えないビルドでは、書く口だけが reject する（落とさない）。
/// ウィジェットは iOS 17 から。15・16 でも呼んで害はない（installed が空になる）。
@objc(FanWidgetPlugin)
public class FanWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FanWidgetPlugin"
    public let jsName = "FanWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBoard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearBoard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pin", returnType: CAPPluginReturnPromise)
    ]

    /// 予定（JSON の文字列）を保存して、置いてあるウィジェットを描き直す
    @objc func update(_ call: CAPPluginCall) {
        guard let data = call.getString("data") else { call.reject("data がありません", "BAD_DATA"); return }
        write(call) { try $0.writeData(data) }
    }

    /// 背景の写真（JPEG の base64。縦横比はそのまま、長辺 1200px まで）を保存する。どの種類に敷くかは update のデータの photo。
    /// kind があれば、その種類だけの写真（2026-12-20 から。getState の photos がある版だけ）
    @objc func setPhoto(_ call: CAPPluginCall) {
        guard let data = call.getString("base64").flatMap(FanWidgetPhoto.decodeBase64) else {
            call.reject("画像を読めません", "BAD_PHOTO"); return
        }
        let kind = call.getString("kind").flatMap(FanWidgetKind.init(rawValue:))
        write(call) { try $0.writePhoto(data, kind: kind) }
    }

    @objc func clearPhoto(_ call: CAPPluginCall) {
        let kind = call.getString("kind").flatMap(FanWidgetKind.init(rawValue:))
        write(call) { $0.clearPhoto(kind: kind) }
    }

    /// ステッカーのボードの絵。大きさごとの JPEG の base64（S 480×480・M 1014×474・L 1014×1062）を3枚そろえて渡す。
    /// 1枚でも読めなければ reject し、前の3枚を残す。札（M・L の予定）はウィジェットが描く。札の大きさは update のデータの board.mode
    @objc func setBoard(_ call: CAPPluginCall) {
        var images: [FanWidgetStore.Board: Data] = [:]
        for size in FanWidgetStore.Board.allCases {
            guard let data = call.getString(size.rawValue).flatMap(FanWidgetPhoto.decodeBase64) else {
                call.reject("\(size.rawValue) の画像を読めません", "BAD_PHOTO"); return
            }
            images[size] = data
        }
        write(call) { try $0.writeBoard(images) }
    }

    @objc func clearBoard(_ call: CAPPluginCall) {
        write(call) { $0.clearBoard() }
    }

    @objc func getState(_ call: CAPPluginCall) {
        let store = FanWidgetStore.shared()
        // 置いてあるウィジェットの種類（next・deadline・calendar・money・board）。iOS 16 以前は何も無い
        WidgetCenter.shared.getCurrentConfigurations { result in
            let placed = Set(((try? result.get()) ?? []).map(\.kind))
            call.resolve([
                "installed": FanWidgetKind.allCases.map(\.rawValue).filter(placed.contains),
                "hasPhoto": store?.hasPhoto ?? false,
                // 2026-12-20 から: 自分だけの写真がある種類（あることで、種類ごとの写真を受け付ける版だと分かる）
                "photos": store?.photoKinds.map(\.rawValue) ?? [],
                "hasBoard": store?.hasBoard ?? false,
                "canPin": false,
                "done": store?.readDone() ?? []
            ])
        }
    }

    /// iOS には、アプリからホームに置く方法が無い
    @objc func pin(_ call: CAPPluginCall) {
        call.reject("iOS ではアプリから置けません", "UNSUPPORTED")
    }

    private func write(_ call: CAPPluginCall, _ body: (FanWidgetStore) throws -> Void) {
        guard let store = FanWidgetStore.shared() else { call.reject("ウィジェットの置き場所が使えません", "UNAVAILABLE"); return }
        do {
            try body(store)
            WidgetCenter.shared.reloadAllTimelines()
            call.resolve()
        } catch FanWidgetError.badPhoto {
            call.reject("画像を読めません", "BAD_PHOTO")
        } catch FanWidgetError.badData {
            call.reject("予定のデータを読めません", "BAD_DATA")
        } catch {
            call.reject("保存できませんでした", "WRITE_FAILED")
        }
    }
}
