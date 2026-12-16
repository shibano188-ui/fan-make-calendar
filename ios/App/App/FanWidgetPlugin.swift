import Capacitor
import WidgetKit

/// ホーム画面のウィジェットに、予定と写真を渡す口。JS からは registerPlugin('FanWidget')。
///
/// 置き場所は App Group（FanWidgetStore）。使えないビルドでは、書く口だけが reject する（落とさない）。
/// ウィジェットは iOS 17 から。15・16 でも呼んで害はない（supported が false になる）。
@objc(FanWidgetPlugin)
public class FanWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FanWidgetPlugin"
    public let jsName = "FanWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pin", returnType: CAPPluginReturnPromise)
    ]

    /// 予定（JSON の文字列）を保存して、置いてあるウィジェットを描き直す
    @objc func update(_ call: CAPPluginCall) {
        guard let data = call.getString("data") else { call.reject("data がありません", "BAD_DATA"); return }
        write(call) { try $0.writeData(data) }
    }

    /// 写真（JPEG の base64）を保存する。粗い画像もここで先に作る
    @objc func setPhoto(_ call: CAPPluginCall) {
        guard let base64 = call.getString("base64"),
              let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters), !data.isEmpty else {
            call.reject("画像を読めません", "BAD_PHOTO"); return
        }
        write(call) { try $0.writePhoto(data) }
    }

    @objc func clearPhoto(_ call: CAPPluginCall) {
        write(call) { $0.clearPhoto() }
    }

    @objc func getState(_ call: CAPPluginCall) {
        let store = FanWidgetStore.shared()
        var supported = false
        if #available(iOS 17, *) { supported = store != nil }
        WidgetCenter.shared.getCurrentConfigurations { result in
            let placed = Set(((try? result.get()) ?? []).map(\.kind))
            call.resolve([
                "installed": FanWidgetKind.allCases.map(\.rawValue).filter(placed.contains),
                "hasPhoto": store?.hasPhoto ?? false,
                "canPin": false,
                "done": store?.readDone() ?? [],
                "supported": supported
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
