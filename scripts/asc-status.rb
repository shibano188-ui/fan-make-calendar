#!/usr/bin/env ruby
# App Store Connect の今の状態を読むだけ（何も書き換えない）。scripts/release.sh が「もう済んだか」を見るのに使う。
#
#   ruby scripts/asc-status.rb 1.31 48
#
# 出力は bash で読める KEY=値 の行:
#   LIVE=1.30              配信中の版
#   VERSION=PREPARE_FOR_SUBMISSION  指定した版の状態（無ければ NONE）
#   BUILD=VALID            指定したビルドの処理の状態（無ければ NONE）
#   MAX_BUILD=47           この版で一番大きいビルド番号
#   NOTES=123              審査メモの字数（無ければ 0）

require_relative 'asc_client'

version, build = ARGV
abort 'usage: asc-status.rb <version> <build>' unless version && build

vers = ASC.req(:get, "apps/#{ASC::APP_ID}/appStoreVersions?limit=20&filter[platform]=IOS")['data']
live = vers.find { |v| v['attributes']['appStoreState'] == 'READY_FOR_SALE' }
mine = vers.find { |v| v['attributes']['versionString'] == version }
puts "LIVE=#{live ? live['attributes']['versionString'] : 'NONE'}"
puts "VERSION=#{mine ? mine['attributes']['appStoreState'] : 'NONE'}"

builds = ASC.req(:get, "builds?filter[app]=#{ASC::APP_ID}&filter[preReleaseVersion.version]=#{version}&limit=50")['data']
b = builds.find { |x| x['attributes']['version'] == build.to_s }
puts "BUILD=#{b ? b['attributes']['processingState'] : 'NONE'}"
puts "MAX_BUILD=#{builds.map { |x| x['attributes']['version'].to_i }.max || 0}"

notes = 0
if mine
  d = ASC.req(:get, "appStoreVersions/#{mine['id']}/appStoreReviewDetail", allow_fail: true)
  notes = d&.dig('data', 'attributes', 'notes').to_s.length
end
puts "NOTES=#{notes}"
