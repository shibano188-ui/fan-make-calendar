import { REGIONS } from '../../lib/prefectures';

/** おまかせの「どこで」に並べる地域。数の少ない所は隣とまとめて、6つにする */
export const AREAS = [['北海道', '東北'], ['関東'], ['中部'], ['近畿'], ['中国', '四国'], ['九州', '沖縄']]
  .map((names) => ({ name: names.join('・'), prefectures: REGIONS.filter((r) => names.includes(r.name)).flatMap((r) => [...r.prefectures]) }));

/** 条件の地域を短く言う。地域がまるごと入っていれば「関東」、そうでなければ都道府県 */
export function areaText(prefectures: string[]): string {
  const names: string[] = [];
  let rest = prefectures;
  for (const a of AREAS) {
    if (!a.prefectures.every((p) => rest.includes(p))) continue;
    names.push(a.name);
    rest = rest.filter((p) => !a.prefectures.includes(p));
  }
  const all = [...names, ...rest];
  return all.length > 3 ? `${all.slice(0, 2).join('・')}ほか` : all.join('・');
}
