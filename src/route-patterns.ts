import { CONFIG } from './config.ts';
import {
  bigRoad, busRides, plausibleRide, candidatesFor, choose, dist, fits, shouldAsk, Heap, lineLength, msFor, nearestNode, nearestOnBus, passCount, passesAlong, passesOf,
  sameRatio, shortestRoad, toLatLon, toP, WALK, walkCandidate,
  type Inference, type LatLon, type Network, type P, type Pass, type PassMode, type Pattern,
} from './route.ts';

// 遠い移動(直線 passAskMinM 以上)で、利用者が選ぶ経路を作る。徒歩・自転車・車・バス1本と、
// 「歩きかバスで駅へ → 電車 → 歩きかバスで到着地へ」の組み合わせ

type Leg = { mode: PassMode; line: P[]; m: number; stations?: { spot: string; m: number }[] };
/** 出発地(到着地)と駅の間。ms は待ち時間を含むおよその時間 */
interface Access { kind: 'walk' | 'bus'; ms: number; legs: () => Leg[]; name: string }

/** 歩く道のりは直線のおよそ1.3倍。経路を絞るまでは、道を探さずこれで見積もる */
const WALK_DETOUR = 1.3;
const SPEED: Record<PassMode, [number, number]> = {
  walk: [CONFIG.passWalkKmh, CONFIG.passWalkMaxKmh], bike: [CONFIG.passBikeKmh, CONFIG.passBikeMaxKmh], bus: [CONFIG.passBusKmh, CONFIG.passBusMaxKmh],
  train: [CONFIG.passTrainKmh, CONFIG.passTrainMaxKmh], car: [CONFIG.passCarKmh, CONFIG.passCarMaxKmh],
};
const busName = (name: string) => name.split(/[\s ::]/)[0];

const makePattern = (
  legs: Leg[], modes: PassMode[], waitMs: number, passes: Pass[], stops: Pattern['stops'], title: string, sub: string,
): Pattern => ({
  mode: modes[0], modes, title, sub, stops, passes,
  lengthM: legs.reduce((s, l) => s + l.m, 0),
  typicalMs: waitMs + legs.reduce((s, l) => s + msFor(l.m, SPEED[l.mode][0]), 0),
  fastestMs: legs.reduce((s, l) => s + msFor(l.m, SPEED[l.mode][1]), 0),
  legs: legs.map((l) => ({ mode: l.mode, line: l.line.map(toLatLon) })),
  line: legs.flatMap((l) => l.line).map(toLatLon),
});

/** 区間ごとの通過をつなぐ。電車はたどった駅だけ(線路のそばのバス停は取らない) */
function passesOfLegs(net: Network, legs: Leg[]): Pass[] {
  const found = new Map<string, number>();
  let along = 0;
  for (const l of legs) {
    const list = l.stations ? l.stations.map((s) => ({ spotId: s.spot, alongM: along + s.m })) : passesAlong(net, l.line, CONFIG.passNearM, along);
    for (const p of list) if (p.spotId && !found.has(p.spotId)) found.set(p.spotId, p.alongM);
    along += l.m;
  }
  return [...found].map(([spotId, alongM]) => ({ spotId, alongM }));
}

/** 駅のつながりの上で、from から全部の駅への最短経路 */
function railTree(net: Network, from: number) {
  const { adj } = net.rail;
  const m = new Float64Array(adj.length).fill(Infinity), via = new Int32Array(adj.length).fill(-1), done = new Uint8Array(adj.length);
  const heap = new Heap();
  m[from] = 0;
  heap.push(0, from);
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    for (const e of adj[u]) if (m[u] + e.m < m[e.to]) { m[e.to] = m[u] + e.m; via[e.to] = u; heap.push(m[e.to], e.to); }
  }
  return { m, path: (to: number) => { const p: number[] = []; for (let u = to; u >= 0; u = via[u]) p.push(u); return p.reverse(); } };
}

/** たどった駅の列で、乗り換える駅。1本の路線でできるだけ先まで行くのをくり返す */
export function transferStations(net: Network, path: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < path.length - 1;) {
    let best = i + 1;
    for (const line of net.rail.lines) {
      let j = i;
      while (j < path.length && line.has(path[j])) j++;
      best = Math.max(best, j - 1);
    }
    i = best;
    if (i < path.length - 1) out.push(path[i]);
  }
  return out;
}

function transitPatterns(net: Network, A: P, B: P, elapsedMs: number): Pattern[] {
  const { pts, adj, name, spot } = net.rail;
  const trees = new Map<number, ReturnType<typeof railTree>>();
  const tree = (i: number) => { let t = trees.get(i); if (!t) trees.set(i, (t = railTree(net, i))); return t; };
  const trainMs = (i: number, path: number[], to: number) => msFor(tree(i).m[to], CONFIG.passTrainKmh) + CONFIG.passTrainWaitMs + transferStations(net, path).length * CONFIG.passTransferMs;

  const walkLeg = (from: P, to: P): Leg => {
    const s = nearestNode(net, from, WALK, CONFIG.passSnapM), t = nearestNode(net, to, WALK, CONFIG.passSnapM);
    const road = s != null && t != null && s !== t ? shortestRoad(net, s, t, WALK) : null;
    const line = road ? [from, ...road.pts, to] : [from, to];
    return { mode: 'walk', line, m: lineLength(line) };
  };
  const straight = (a: P, b: P): Leg => ({ mode: 'walk', line: [a, b], m: dist(a, b) });

  /** q と駅の間の行き方(歩きと、いちばん早いバス)。線は q → 駅 の向き */
  const accessOf = (q: P): Map<number, Access[]> => {
    const walk = new Map<number, Access>(), bus = new Map<number, Access>();
    const atStations: number[] = [];
    pts.forEach((p, i) => {
      const d = dist(p, q);
      if (d <= CONFIG.passAtStationM) atStations.push(i);
      let legs: Leg[] | null = null;
      if (d <= CONFIG.passStationWalkM) walk.set(i, { kind: 'walk', ms: msFor(d * WALK_DETOUR, CONFIG.passWalkKmh), legs: () => (legs ??= [walkLeg(q, p)]), name: '' });
    });
    for (const route of net.bus) {
      const a = nearestOnBus(net, route, q);
      if (!a) continue;
      const ride = busRides(net, route, a);
      pts.forEach((p, i) => {
        const b = nearestOnBus(net, route, p), r = b && ride(b);
        if (!b || !r || !plausibleRide(r.m, a.p, b.p)) return;
        const ms = msFor(a.d + b.d, CONFIG.passWalkKmh) + msFor(r.m, CONFIG.passBusKmh) + CONFIG.passBusWaitMs;
        if (ms >= (bus.get(i)?.ms ?? Infinity)) return;
        bus.set(i, { kind: 'bus', ms, name: busName(route.name), legs: () => [straight(q, a.p), { mode: 'bus', line: r.line(), m: r.m }, straight(b.p, p)] });
      });
    }
    // 駅にいるのに、電車で行くほうが早い駅へバスで行く(着いた駅からさらにバスに乗る、も同じ)のは不自然なので外す
    for (const [i, b] of bus) {
      if (atStations.some((s) => s === i || (Number.isFinite(tree(s).m[i]) && trainMs(s, tree(s).path(i), i) <= b.ms))) bus.delete(i);
    }
    const out = new Map<number, Access[]>();
    for (const group of [walk, bus]) for (const [i, a] of group) out.set(i, [...(out.get(i) ?? []), a]);
    return out;
  };

  const fromA = accessOf(A), toB = accessOf(B);
  interface Rough { typicalMs: number; modes: PassMode[]; build: () => Pattern }
  const rough: Rough[] = [];

  for (const route of net.bus) {
    const a = nearestOnBus(net, route, A), b = a && nearestOnBus(net, route, B);
    const r = a && b && busRides(net, route, a)(b);
    if (!a || !b || !r || r.m === 0 || !plausibleRide(r.m, a.p, b.p)) continue;
    rough.push({
      modes: ['bus'], typicalMs: msFor(a.d + b.d, CONFIG.passWalkKmh) + msFor(r.m, CONFIG.passBusKmh) + CONFIG.passBusWaitMs,
      build: () => {
        const legs: Leg[] = [straight(A, a.p), { mode: 'bus', line: r.line(), m: r.m }, straight(b.p, B)];
        return makePattern(legs, ['bus'], CONFIG.passBusWaitMs, passesOfLegs(net, legs), [], 'バス1本で', `バス(${busName(route.name)})`);
      },
    });
  }

  for (const [i, starts] of fromA) for (const [j, ends] of toB) {
    if (i === j || !Number.isFinite(tree(i).m[j])) continue;
    const path = tree(i).path(j);
    const ride = trainMs(i, path, j);
    for (const s of starts) for (const e of ends) {
      // 歩いて乗る(降りる)なら、途中でもっと近い駅を通り過ぎない
      if (s.kind === 'walk' && path.some((x) => dist(pts[x], A) < dist(pts[i], A))) continue;
      if (e.kind === 'walk' && path.some((x) => dist(pts[x], B) < dist(pts[j], B))) continue;
      const buses = Number(s.kind === 'bus') + Number(e.kind === 'bus');
      const modes: PassMode[] = buses ? ['train', 'bus'] : ['train'];
      rough.push({
        modes, typicalMs: s.ms + ride + e.ms,
        build: () => {
          const hops = path.slice(1).map((to, k) => adj[path[k]].find((x) => x.to === to)!);
          let along = 0;
          const stations = path.map((x, k) => ({ spot: spot[x], m: k ? (along += hops[k - 1].m) : 0 }));
          const train: Leg = { mode: 'train', line: [pts[i], ...hops.flatMap((h) => h.line.slice(1))], m: along, stations };
          const back = e.legs().map((l) => ({ ...l, line: [...l.line].reverse() })).reverse();
          const legs = [...s.legs(), train, ...back];
          const changes = transferStations(net, path);
          const at = changes.map((x) => name[x]).join('・');
          const sub = [...(s.kind === 'bus' ? [`バス(${s.name})`] : []), `電車${at ? `(${at}で乗り換え)` : ''}`, e.kind === 'bus' ? `バス(${e.name})` : '徒歩'].join(' → ');
          const title = s.kind === 'bus' ? (e.kind === 'bus' ? `${name[i]}で電車、${name[j]}でバス` : `${name[i]}で電車に`) : e.kind === 'bus' ? `${name[j]}でバスに` : `電車で${name[j]}へ`;
          return makePattern(legs, modes, CONFIG.passTrainWaitMs + buses * CONFIG.passBusWaitMs + changes.length * CONFIG.passTransferMs, passesOfLegs(net, legs),
            [i, ...changes, j].map((x) => ({ name: name[x], ...toLatLon(pts[x]) })), title, sub);
        },
      });
    }
  }

  // いちばん早い行き方よりずっと遅いものは、ふつう使わないので外す
  const limit = Math.min(...rough.map((r) => r.typicalMs)) * CONFIG.passFitFactor + CONFIG.passFitSlackMs;
  const out: Pattern[] = [];
  for (const key of ['train', 'bus', 'train,bus']) {
    const group = rough.filter((r) => r.modes.join() === key && r.typicalMs <= limit);
    const near = byTime(group, elapsedMs).slice(0, CONFIG.passOptionMax * 3).map((r) => r.build()).sort((a, b) => a.typicalMs - b.typicalMs);
    const kept: Pattern[] = [];
    for (const p of near) if (!kept.some((k) => sameRatio(k, p) >= CONFIG.passSameRatio)) kept.push(p);
    out.push(...kept);
  }
  return out;
}

/**
 * 長く閉じていた(待ち・寄り道・滞在が入っていそうな)か。電車・バスの経路のうち最も早いものの
 * ふつうの時間 × passFitFactor + passFitSlackMs を超えたとき。この場合、時間は「どの経路か」を決める手がかりにならない
 */
function longGap(list: { typicalMs: number; modes?: PassMode[] }[], elapsedMs: number): boolean {
  const transit = list.filter((c) => c.modes?.some((m) => m === 'train' || m === 'bus'));
  const quickest = Math.min(...(transit.length ? transit : list).map((c) => c.typicalMs));
  return Number.isFinite(quickest) && elapsedMs > quickest * CONFIG.passFitFactor + CONFIG.passFitSlackMs;
}

/**
 * 時間に合うものをかかった時間に近い順に、その後に合わないものを早い順に並べる(長く止まっていたときに、遅い経路を先にしないため)。
 * 長く閉じていたときは、近さで選ぶと待った分だけ遅い乗り物に寄ってしまうので、早い順にする
 */
function byTime<T extends { typicalMs: number; modes?: PassMode[] }>(list: T[], elapsedMs: number): T[] {
  if (longGap(list, elapsedMs)) return [...list].sort((a, b) => a.typicalMs - b.typicalMs);
  const off = (c: T) => Math.abs(c.typicalMs - elapsedMs);
  return [...list.filter((c) => fits(c, elapsedMs)).sort((a, b) => off(a) - off(b)), ...list.filter((c) => !fits(c, elapsedMs)).sort((a, b) => a.typicalMs - b.typicalMs)];
}

/** 経路を全部作り、ありそうな順に並べる。先頭が推測 */
export function patternsFor(net: Network, from: LatLon, to: LatLon, elapsedMs: number): Pattern[] {
  const A = toP(from.lat, from.lon), B = toP(to.lat, to.lon);
  const out: Pattern[] = [];
  const walk = walkCandidate(net, A, B);
  if (walk) {
    const line = walk.line.map((p) => toP(p.lat, p.lon));
    out.push(makePattern([{ mode: 'walk', line, m: walk.lengthM }], ['walk'], 0, walk.passes, [], '徒歩だけで', 'いちばん短い道'));
    out.push(makePattern([{ mode: 'bike', line, m: walk.lengthM }], ['bike'], 0, walk.passes, [], '自転車で', 'いちばん短い道'));
  }
  const car = bigRoad(net, A, B);
  if (car) out.push(makePattern([{ mode: 'car', line: car.lines[0], m: car.walkM + car.rideM }], ['car'], 0, passesOf(net, car.lines), [], '車で', '大きな道のいちばん短い道'));
  // 遠い移動は電車・バスが多いので、時間に合うものの中では電車・バスを先にする(車や自転車も同じくらい合うことが多く、時間だけでは決まらない)
  const joined = [...out, ...transitPatterns(net, A, B, elapsedMs)];
  const long = longGap(joined, elapsedMs);
  const all = byTime(joined, elapsedMs);
  const rank = (p: Pattern) => (long || fits(p, elapsedMs) ? 0 : 2) + (p.modes.includes('train') || p.modes.includes('bus') ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b));
}

/**
 * 選んだ乗り物だけで行ける経路を、画面に並べる分だけ選ぶ(options は patternsFor の順)。
 * 時間に合うもののうち、乗り物の組み合わせごとに1つずつを先に入れ、残りをありそうな順に足す。
 * 選んだ乗り物を使う経路が1つも入らなければ、時間に合わなくても1つ入れる
 */
export function listPatterns(options: Pattern[], on: ReadonlySet<PassMode>, elapsedMs: number): Pattern[] {
  const usable = options.filter((p) => p.modes.every((m) => on.has(m)));
  const fit = longGap(usable, elapsedMs) ? usable : usable.filter((p) => fits(p, elapsedMs));
  const seen = new Set<string>();
  const first = fit.filter((p) => !seen.has(p.modes.join()) && seen.add(p.modes.join()));
  for (const m of on) {
    const p = !first.some((x) => x.modes.includes(m)) && usable.find((x) => x.modes.includes(m));
    if (p) first.push(p);
  }
  const picked = new Set([...new Set([...first, ...fit])].slice(0, CONFIG.passOptionMax));
  return usable.filter((p) => picked.has(p));
}

export function inferSegment(net: Network, from: LatLon & { t: number }, to: LatLon & { t: number }): Inference {
  const elapsedMs = to.t - from.t, count = passCount(from, to);
  if (dist(toP(from.lat, from.lon), toP(to.lat, to.lon)) < CONFIG.passAskMinM) {
    // 近い移動は、聞く理由があるときだけ聞く(shouldAsk)
    const cands = candidatesFor(net, from, to);
    if (!shouldAsk(cands, elapsedMs)) return choose(cands, elapsedMs, count);
  }
  const all = patternsFor(net, from, to, elapsedMs);
  if (all.length === 0) return count > 0 ? { kind: 'count', count } : { kind: 'none' };
  const options = all.filter((p) => p.fastestMs <= elapsedMs);
  return options.length ? { kind: 'ask', options } : { kind: 'none' };
}
