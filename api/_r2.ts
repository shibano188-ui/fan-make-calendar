import crypto from 'node:crypto';

// 誕生日の画像を置く Cloudflare R2（2026-12-03 柴野。転送量が無料なので、Supabase の転送量を使わない）。
// 端末から R2 へ直接 PUT するための、期限つきの URL（S3 の署名 v4）を作る。SDK は入れず、署名だけを書いた。
// api/ の関数の数に数えないよう `_` で始めている。
//
// 環境変数（Vercel・柴野が入れる）:
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET
//   R2_PUBLIC_BASE … 公開の URL の頭（例: https://img.fanhive.jp か https://pub-xxxx.r2.dev）。末尾の / は無し

export type R2Config = { accountId: string; keyId: string; secret: string; bucket: string; publicBase: string };

export function r2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID, keyId = process.env.R2_ACCESS_KEY_ID, secret = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET, publicBase = process.env.R2_PUBLIC_BASE?.replace(/\/+$/, '');
  if (!accountId || !keyId || !secret || !bucket || !publicBase) return null;
  return { accountId, keyId, secret, bucket, publicBase };
}

const hmac = (key: crypto.BinaryLike, s: string) => crypto.createHmac('sha256', key).update(s).digest();
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** 署名 v4 の期限つき URL（クエリに署名を入れる形）。headers は小文字の名前で、host を含める */
export function presign(o: { method: string; host: string; path: string; region: string; service: string; headers: Record<string, string>;
  keyId: string; secret: string; expiresSec: number; now: Date }): string {
  const amzDate = o.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${o.region}/${o.service}/aws4_request`;
  const names = Object.keys(o.headers).sort();
  const signedHeaders = names.join(';');
  const query = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${o.keyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(o.expiresSec)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const canonical = [o.method, o.path, query, names.map((n) => `${n}:${o.headers[n]}\n`).join(''), signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac(`AWS4${o.secret}`, day), o.region), o.service), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSign).update(toSign).digest('hex');
  return `https://${o.host}${o.path}?${query}&X-Amz-Signature=${sig}`;
}

/** key に PUT できる URL。content-type と content-length も署名に入れる（違う種類・大きさは R2 が断る） */
export function presignPut(c: R2Config, key: string, contentType: string, contentLength: number, expiresSec = 300): string {
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  return presign({
    method: 'PUT', host, path: `/${c.bucket}/${key.split('/').map(enc).join('/')}`, region: 'auto', service: 's3',
    headers: { 'content-length': String(contentLength), 'content-type': contentType, host },
    keyId: c.keyId, secret: c.secret, expiresSec, now: new Date(),
  });
}

/** 公開の URL のファイルを消す（アカウント削除のとき）。うちの R2 の URL でなければ何もしない。失敗しても投げない */
export async function deleteByUrl(c: R2Config, url: string): Promise<void> {
  if (!url.startsWith(`${c.publicBase}/`)) return;
  const key = url.slice(c.publicBase.length + 1);
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const signed = presign({
    method: 'DELETE', host, path: `/${c.bucket}/${key.split('/').map(enc).join('/')}`, region: 'auto', service: 's3',
    headers: { host }, keyId: c.keyId, secret: c.secret, expiresSec: 60, now: new Date(),
  });
  await fetch(signed, { method: 'DELETE' }).catch(() => undefined);
}
