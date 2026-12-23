#!/usr/bin/env ruby
# 編集中の版の説明文（ja）を書き換える。説明文は新しい版を出すときしか変えられない。
#
#   ruby scripts/asc-description.rb 1.27 <説明文のテキストファイル>
#
# 先に asc-new-version.rb で版を作っておく。書いたあと読み直して、新機能と一緒に表示する
# （新機能は書き込みに失敗しても空のまま残ることがある。→ Obsidian Knowledge/app-store-whats-new-invalid-characters.md）

require_relative 'asc_client'

version = ARGV[0]
file    = ARGV[1]
abort 'usage: asc-description.rb <version> <説明文のファイル>' unless version && file && File.exist?(file)
text = File.read(file).strip
abort '説明文が空' if text.empty?
abort "説明文が4000字を超えている（#{text.length}字）" if text.length > 4000

vers = ASC.req(:get, "apps/#{ASC::APP_ID}/appStoreVersions?limit=20")['data']
v = vers.find { |x| x['attributes']['versionString'] == version } or abort "版 #{version} が無い（先に asc-new-version.rb）"
locs = ASC.req(:get, "appStoreVersions/#{v['id']}/appStoreVersionLocalizations?limit=50")['data']
ja = locs.find { |l| l['attributes']['locale'] == 'ja' } or abort 'ja のローカライズが無い'

ASC.req(:patch, "appStoreVersionLocalizations/#{ja['id']}", body: {
  data: { type: 'appStoreVersionLocalizations', id: ja['id'], attributes: { description: text } },
})

got = ASC.req(:get, "appStoreVersionLocalizations/#{ja['id']}")['data']['attributes']
puts "説明文（#{got['description'].to_s.length}字）: #{got['description'] == text ? '入った' : '⚠️ 書いたものと違う'}"
puts "新機能: #{got['whatsNew'].to_s.empty? ? '⚠️ 空' : got['whatsNew']}"
