# 使い方（プロジェクト直下から）:
#   GEM_HOME=/opt/homebrew/Cellar/cocoapods/<version>/libexec ruby scripts/add-widget-extension.rb
#   ※ xcodeproj gem は CocoaPods に同梱されている（brew install cocoapods）
#
# ホーム画面のウィジェット（FanHiveWidget）のターゲットを App.xcodeproj に追加する。
# 形は scripts/add-share-extension.rb と同じ。冪等（足りない物だけ足す。何度流しても同じ結果）。
require 'xcodeproj'

PROJ = 'ios/App/App.xcodeproj'
EXT_NAME = 'FanHiveWidget'
EXT_DIR  = 'FanHiveWidget'
# ウィジェットだけが使うファイル
SOURCES   = %w[FanHiveWidget.swift FanWidgetParts.swift FanWidgetViews.swift FanWidgetPlan.swift]
# 本体のプラグインも使うファイル（両方のターゲットに入れる）
SHARED    = %w[FanWidgetStore.swift]
RESOURCES = %w[Fonts/Outfit-Bold.ttf Fonts/Outfit-ExtraBold.ttf Fonts/OUTFIT-OFL.txt sample-600.jpg sample-16.png]
OTHERS    = %w[Info.plist FanHiveWidget.entitlements]
XCCONFIG  = 'FanHiveWidget.xcconfig'

project = Xcodeproj::Project.open(PROJ)
app = project.targets.find { |t| t.name == 'App' }
abort('App ターゲットが見つからない') unless app

ext = project.targets.find { |t| t.name == EXT_NAME }
created = ext.nil?
ext ||= project.new_target(:app_extension, EXT_NAME, :ios, '17.0')

# ── ファイル ──
group = project.main_group.find_subpath(EXT_DIR, true)
group.set_source_tree('SOURCE_ROOT')
group.set_path(EXT_DIR)
ref = lambda do |g, path|
  g.files.find { |f| f.path == path } || g.new_reference(path)
end
add_source = lambda do |target, file|
  target.add_file_references([file]) unless target.source_build_phase.files_references.include?(file)
end
SOURCES.each { |f| add_source.call(ext, ref.call(group, f)) }
SHARED.each do |f|
  file = ref.call(group, f)
  add_source.call(ext, file)
  add_source.call(app, file)
end
RESOURCES.each do |f|
  file = ref.call(group, f)
  ext.resources_build_phase.add_file_reference(file, true)
end
OTHERS.each { |f| ref.call(group, f) }

app_group = project.main_group.find_subpath('App', false)
add_source.call(app, ref.call(app_group, 'FanWidgetPlugin.swift'))

# ── 設定 ──（版の番号・チームは、毎回本体に合わせ直す）
ext.build_configurations.each do |config|
  base = app.build_configuration_list.build_settings(config.name)
  s = config.build_settings
  s['INFOPLIST_FILE'] = "#{EXT_DIR}/Info.plist"
  s['CODE_SIGN_ENTITLEMENTS'] = "#{EXT_DIR}/FanHiveWidget.entitlements"
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'jp.llp.fanhive.FanHiveWidget'
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['SWIFT_VERSION'] = base['SWIFT_VERSION'] || '5.0'
  # ウィジェットのボタン・containerBackground は iOS 17 から。本体は 15 のままで、15・16 の端末には出ないだけ。
  # 17.0 は xcconfig に書く（pbxproj に書くと cap sync が本体の最低 OS と取り違える。理由は xcconfig の中）
  s.delete('IPHONEOS_DEPLOYMENT_TARGET')
  config.base_configuration_reference = ref.call(group, XCCONFIG)
  s['TARGETED_DEVICE_FAMILY'] = base['TARGETED_DEVICE_FAMILY'] || '1'
  s['MARKETING_VERSION'] = base['MARKETING_VERSION']
  s['CURRENT_PROJECT_VERSION'] = base['CURRENT_PROJECT_VERSION']
  s['DEVELOPMENT_TEAM'] = base['DEVELOPMENT_TEAM']
  s['CODE_SIGN_STYLE'] = 'Automatic'
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  s['SKIP_INSTALL'] = 'YES'
end

# ── 本体に埋め込む（PlugIns/ に入らないと、ウィジェットを選ぶ画面に出ない）──
app.add_dependency(ext) unless app.dependency_for_target(ext)
embed = app.build_phases.find do |ph|
  ph.is_a?(Xcodeproj::Project::Object::PBXCopyFilesBuildPhase) &&
    ph.symbol_dst_subfolder_spec == :plug_ins
end
if embed.nil?
  embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
  embed.symbol_dst_subfolder_spec = :plug_ins
  embed.dst_path = ''
end
unless embed.files_references.include?(ext.product_reference)
  build_file = embed.add_file_reference(ext.product_reference)
  build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end

project.save
puts created ? "#{EXT_NAME} を追加した" : "#{EXT_NAME} はもうある。足りない物だけ足して、版の番号を本体に合わせた"
