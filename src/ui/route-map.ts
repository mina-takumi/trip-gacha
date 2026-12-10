import type { LatLon, PassMode, Pattern } from '../route.ts';
import { esc } from './html.ts';

// 経路を選ぶ画面の地図。候補の線を、アプリの地図と同じ道のデータ(public/map/base.json)の上に描く

export interface BaseRoads { big: number[][]; mid: number[][]; small: number[][] }

let loading: Promise<BaseRoads | null> | null = null;
/** 道のデータを読む(地図画面で読むものと同じ。端末に保存済み)。読めなければ null で、道なしで描く */
export function loadBaseRoads(): Promise<BaseRoads | null> {
  loading ??= fetch('map/base.json')
    .then((r) => { if (!r.ok) throw new Error(r.statusText); return r.json(); })
    .then((d: BaseRoads) => ({ big: d.big, mid: d.mid, small: d.small }))
    .catch(() => { loading = null; return null; });
  return loading;
}

export const MODE_COLOR: Record<PassMode, string> = { train: '#E8552F', bus: '#2FA9A0', walk: '#22303C', bike: '#B97A00', car: '#5B4FA0' };

const W = 340, H = 200, PAD = 22;

/** 1/100000 度の整数(2点目からは差)を [経度, 緯度] の並びに戻す。一度だけ */
const decoded = new WeakMap<number[], [number, number][]>();
function decode(e: number[]): [number, number][] {
  let pts = decoded.get(e);
  if (!pts) {
    pts = [];
    let x = 0, y = 0;
    for (let i = 0; i < e.length; i += 2) { x += e[i]; y += e[i + 1]; pts.push([x / 1e5, y / 1e5]); }
    decoded.set(e, pts);
  }
  return pts;
}

/**
 * shown は一覧に並べた経路(地図の範囲を決める。選び直しても動かない)、sel は選んでいる経路(線と駅名を出す)。
 * from は閉じる前にいた場所、to は開いた場所
 */
export function routeMapSvg(shown: Pattern[], sel: Pattern | null, from: LatLon, to: LatLon, roads: BaseRoads | null): string {
  const all = [from, to, ...shown.flatMap((p) => p.legs.flatMap((l) => l.line))];
  const lats = all.map((p) => p.lat), lons = all.map((p) => p.lon);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const cos = Math.cos(((minLat + maxLat) / 2 * Math.PI) / 180);
  const k = Math.min((W - 2 * PAD) / (((maxLon - minLon) * cos) || 1e-6), (H - 2 * PAD) / ((maxLat - minLat) || 1e-6));
  const X = (lon: number) => W / 2 + (lon - (minLon + maxLon) / 2) * cos * k;
  const Y = (lat: number) => H / 2 - (lat - (minLat + maxLat) / 2) * k;
  const path = (pts: LatLon[]) => {
    let out = '', px = NaN, py = NaN;
    pts.forEach((p, i) => {
      const x = X(p.lon), y = Y(p.lat);
      if (i && i < pts.length - 1 && Math.hypot(x - px, y - py) < 1.2) return;
      out += `${out ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
      px = x; py = y;
    });
    return out;
  };

  const base = roads
    ? (['small', 'mid', 'big'] as const).map((kind) => {
      let d = '';
      for (const e of roads[kind]) {
        const pts = decode(e);
        if (pts.some(([lon, lat]) => { const x = X(lon), y = Y(lat); return x > -20 && x < W + 20 && y > -20 && y < H + 20; })) d += path(pts.map(([lon, lat]) => ({ lat, lon })));
      }
      return `<path d="${d}" stroke="#D8CDB8" stroke-width="${kind === 'big' ? 2.4 : kind === 'mid' ? 1.3 : .7}"/>`;
    }).join('')
    : '';

  const legs = sel
    ? sel.legs.map((l) => `<path d="${path(l.line)}" stroke="#fff" stroke-width="8"/>`).join('')
      + sel.legs.map((l) => `<path d="${path(l.line)}" stroke="${MODE_COLOR[l.mode]}" stroke-width="4.5" ${l.mode === 'walk' ? 'stroke-dasharray=".5 7"' : ''}/>`).join('')
    : '';
  // 端の近くの文字は、はみ出さないように内側へ伸ばす
  const label = (x: number, y: number, text: string) =>
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${x < 45 ? 'start' : x > W - 45 ? 'end' : 'middle'}" font-size="11.5" font-weight="900" fill="#22303C" stroke="#FFFDF7" stroke-width="3" paint-order="stroke">${esc(text)}</text>`;
  const stops = (sel?.stops ?? []).map((s) => `<circle cx="${X(s.lon).toFixed(1)}" cy="${Y(s.lat).toFixed(1)}" r="4" fill="#fff" stroke="#22303C" stroke-width="2"/>${label(X(s.lon), Y(s.lat) - 8, s.name)}`).join('');
  const [fx, fy, tx, ty] = [X(from.lon), Y(from.lat), X(to.lon), Y(to.lat)];
  const ends = `<circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="5" fill="#fff" stroke="#22303C" stroke-width="2.5"/>${label(fx, fy + 17, '出発')}`
    + `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="5.5" fill="#22303C"/>${label(tx, ty - 9, 'いまここ')}`;

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(sel ? `${sel.title}の道すじ` : '道すじの地図')}"><g fill="none" stroke-linecap="round" stroke-linejoin="round">${base}${legs}</g>${stops}${ends}</svg>`;
}
