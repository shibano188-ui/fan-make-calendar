#!/usr/bin/env ruby
# 編集中の版のアプリ名・サブタイトル・キーワードを書き換える（日本語）。
#
#   ruby scripts/asc-store-text.rb 1.15
#
# アプリ名・サブタイトルは appInfo（配信中ではない方）に、キーワードは版ごとに入る。
# 先に asc-new-version.rb で版を作っておく。

require_relative 'asc_client'

# 2026-12-19 柴野: 検索窓の候補で打たれている「推し活カレンダー」を頭に残す形に決め直した（12/16 の案は打たれていない言葉を狙っていた）。
# 2026-12-16 柴野: 大型アップデートに合わせて決め直した（docs/app-store-submission.md の「大型アップデート（PR #152）の版」と同じ。どちらも30文字まで）
NAME = '推し活カレンダー FanHive - グッズの発売日・締切'
# 2027-01-03 柴野: フォローだけでは予約の開始は届かないので、言える事に合わせた
SUB  = '作品をフォローすると、予約の締切を朝にお知らせ'
# 題名・サブタイトルにある言葉は入れない。カタカナの「ファンハイブ」でも出るように入れる。「一番くじ」はほかの会社の商標なので外した（100文字まで）
KW   = 'ファンハイブ,推し,オタ活,スケジュール,アニメ,キャラ,コラボカフェ,イベント,受注,再入荷,抽選,誕生日,手帳,缶バッジ,フィギュア,ぬい,アクスタ,ポップアップ,ウィジェット,予定表,オタク'

version = ARGV[0] or abort 'usage: asc-store-text.rb <version>'

info = ASC.req(:get, "apps/#{ASC::APP_ID}/appInfos")['data']
  .find { |i| (i['attributes']['appStoreState'] || i['attributes']['state']) != 'READY_FOR_SALE' }
abort '編集できる appInfo が無い（先に版を作る）' unless info
loc = ASC.req(:get, "appInfos/#{info['id']}/appInfoLocalizations")['data'].find { |l| l['attributes']['locale'] == 'ja' }
ASC.req(:patch, "appInfoLocalizations/#{loc['id']}",
        body: { data: { type: 'appInfoLocalizations', id: loc['id'], attributes: { name: NAME, subtitle: SUB } } })

v = ASC.req(:get, "apps/#{ASC::APP_ID}/appStoreVersions?limit=5")['data'].find { |x| x['attributes']['versionString'] == version }
abort "版 #{version} が無い" unless v
vl = ASC.req(:get, "appStoreVersions/#{v['id']}/appStoreVersionLocalizations")['data'].find { |l| l['attributes']['locale'] == 'ja' }
ASC.req(:patch, "appStoreVersionLocalizations/#{vl['id']}",
        body: { data: { type: 'appStoreVersionLocalizations', id: vl['id'], attributes: { keywords: KW } } })

a = ASC.req(:get, "appInfoLocalizations/#{loc['id']}")['data']['attributes']
b = ASC.req(:get, "appStoreVersionLocalizations/#{vl['id']}")['data']['attributes']
puts "アプリ名:     #{a['name']}", "サブタイトル: #{a['subtitle']}", "キーワード:   #{b['keywords']}", "新機能:       #{b['whatsNew']}"
