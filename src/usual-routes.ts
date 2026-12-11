import { CONFIG } from './config.ts';
import { haversineDistanceM } from './geofence.ts';

// 「いつもの道」: 同じ出発・到着の組で同じ経路を何度か選んだら、次からは聞かずにその経路にする。
// 位置の座標は保存しない(出発と到着の最寄りの駅・バス停の id と、選んだ経路の名前だけ)。端末の中だけに置き、
// クラウド同期・書き出しファイル・友達のQRには入れない(store.ts の exportJson が取り除く)

export interface UsualRoute {
  /** 選んだ経路の名前(題名と説明)。経路は毎回データから作り直すので、座標ではなく名前で照らす */
  sig: string;
  /** 同じ経路を続けて選んだ点数。選び直した答えは1、最初から選んである経路のまま決めた答えは0.5(押しっぱなしで固まらないため) */
  count: number;
  /** 聞かずに自動で決めた回数。何回か続いたら1回聞き直す(間違いが固まったままにならないため) */
  auto: number;
  /** 最後に選んだ日時。覚える数の上限を超えたとき、古いものから消す */
  t: number;
}
export type UsualRoutes = Record<string, UsualRoute>;

export const emptyUsual = (): UsualRoutes => ({});

export const routeKey = (fromSpot: string, toSpot: string) => `${fromSpot}>${toSpot}`;
export const signature = (p: { title: string; sub: string }) => `${p.title}|${p.sub}`;

/** 近くの駅・バス停のうち最も近いもの。maxM 以内に無ければ null(その区間は覚えない) */
export function nearSpotId(spots: { id: string; lat: number; lon: number }[], p: { lat: number; lon: number }, maxM: number = CONFIG.usualNearM): string | null {
  let best: string | null = null, bestD = maxM;
  for (const s of spots) {
    const d = haversineDistanceM(p.lat, p.lon, s.lat, s.lon);
    if (d <= bestD) { bestD = d; best = s.id; }
  }
  return best;
}

/** 聞いて答えが来たとき。同じ経路なら回数を足し、違う経路ならその経路から数え直す */
export function learn(routes: UsualRoutes, key: string, sig: string, now: number, touched = true): UsualRoutes {
  const prev = routes[key];
  const step = touched ? 1 : 0.5;
  const next: UsualRoutes = { ...routes, [key]: { sig, count: prev && prev.sig === sig ? prev.count + step : step, auto: 0, t: now } };
  const keys = Object.keys(next);
  if (keys.length > CONFIG.usualMax) {
    for (const k of keys.sort((a, b) => next[a].t - next[b].t).slice(0, keys.length - CONFIG.usualMax)) delete next[k];
  }
  return next;
}

/** 聞かずに使える「いつもの道」。決まった回数以上、続けて同じ経路を選んでいたときだけ */
export function usualFor(routes: UsualRoutes, key: string): UsualRoute | null {
  const r = routes[key];
  return r && r.count >= CONFIG.usualMinCount ? r : null;
}

/** 聞かずに自動で決めた。回数を数え、使った日時を更新する(覚える数の上限で、よく使う道が先に消えないように) */
export function usedAuto(routes: UsualRoutes, key: string, now: number): UsualRoutes {
  const r = routes[key];
  return r ? { ...routes, [key]: { ...r, auto: r.auto + 1, t: now } } : routes;
}

/** 自動で決めた回数が続いたので、今回は聞き直すか */
export const needsRecheck = (r: UsualRoute): boolean => r.auto >= CONFIG.usualRecheckEvery;

export const forget = (routes: UsualRoutes, key: string): UsualRoutes => {
  const next = { ...routes };
  delete next[key];
  return next;
};

/** 端末に保存した記録から読む。形が違うものは捨てる */
export function parseUsual(raw: unknown): UsualRoutes {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: UsualRoutes = {};
  for (const [k, v] of Object.entries(raw)) {
    const r = v as Partial<UsualRoute> | null;
    if (r && typeof r.sig === 'string' && typeof r.count === 'number' && Number.isFinite(r.count) && r.count > 0 && typeof r.t === 'number' && Number.isFinite(r.t)) {
      out[k] = { sig: r.sig, count: r.count, auto: typeof r.auto === 'number' && Number.isFinite(r.auto) && r.auto >= 0 ? Math.floor(r.auto) : 0, t: r.t };
    }
  }
  return out;
}
