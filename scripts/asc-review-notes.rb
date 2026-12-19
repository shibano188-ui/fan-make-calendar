#!/usr/bin/env ruby
# 審査メモ（App Review に関する情報 > メモ）を入れる。版を作ると引き継がれないことがあるので、版ごとに入れる。
#
#   ruby scripts/asc-review-notes.rb 1.31 path/to/review-notes.txt
#
# 冪等。連絡先が無い版には、配信中の版の連絡先を写して作る。

require_relative 'asc_client'

version, file = ARGV
abort 'usage: asc-review-notes.rb <version> <notes.txt>' unless version && file && File.exist?(file)
notes = File.read(file).strip
abort '審査メモが空です' if notes.empty?

vers = ASC.req(:get, "apps/#{ASC::APP_ID}/appStoreVersions?limit=20&filter[platform]=IOS")['data']
v = vers.find { |x| x['attributes']['versionString'] == version } or abort "版 #{version} がありません（先に asc-new-version.rb）"

cur = ASC.req(:get, "appStoreVersions/#{v['id']}/appStoreReviewDetail", allow_fail: true)&.dig('data')
if cur
  ASC.req(:patch, "appStoreReviewDetails/#{cur['id']}", body: { data: { type: 'appStoreReviewDetails', id: cur['id'], attributes: { notes: notes } } })
else
  src = vers.map { |x| ASC.req(:get, "appStoreVersions/#{x['id']}/appStoreReviewDetail", allow_fail: true)&.dig('data') }.compact.first
  attrs = (src ? src['attributes'].slice('contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail', 'demoAccountRequired') : {}).merge('notes' => notes)
  ASC.req(:post, 'appStoreReviewDetails', body: { data: { type: 'appStoreReviewDetails', attributes: attrs,
    relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v['id'] } } } } })
end
back = ASC.req(:get, "appStoreVersions/#{v['id']}/appStoreReviewDetail")['data']['attributes']['notes'].to_s
puts "審査メモを入れた: #{version}（#{back.length}字）"
