import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildNetwork, candidatesFor, type PassMode, type RoadsData, type TransitData } from '../src/route.ts';
import { inferSegment, listPatterns, transferStations } from '../src/route-patterns.ts';

const LON0 = 13930000, LAT0 = 3565000;
const at = (dx: number, dy: number) => ({ lon: (LON0 + dx) / 1e5, lat: (LAT0 + dy) / 1e5 });
const oneNode: RoadsData = { nodes: [LON0, LAT0], edges: [] };

// 横一列のバス路線。道の並びは走る順ではない(東の道 → 西の道 → 真ん中の道)
const way = (from: number) => [LON0 + from, LAT0, 1000, 0];
const busTown: TransitData = {
  busWays: [way(2000), way(0), way(1000)], busRoutes: [['路線', 0, 1, 1]],
  railNodes: [], railEdges: [], railShapes: [], railLines: [],
};

test('バスの道が走る順に並んでいなくても、その路線の道の上を最短で結ぶ(線が飛ばない)', () => {
  const net = buildNetwork(oneNode, busTown, []);
  // 経度0.01度 ≒ 905m。100 → 2900 は 2800 単位 ≒ 2534m
  for (const [a, b] of [[100, 2900], [2900, 100]]) {
    const bus = candidatesFor(net, at(a, 0), at(b, 0)).find((c) => c.mode === 'bus')!;
    assert.ok(Math.abs(bus.lengthM - 2534) < 40, `${bus.lengthM}m`);
    const lons = bus.line.map((p) => p.lon);
    assert.ok(lons.every((x) => x >= at(0, 0).lon - 1e-4 && x <= at(3000, 0).lon + 1e-4), '線が路線の外へ飛ばない');
  }
});

test('電車の乗り換えは、1本の路線で行けるところまでをくり返して数える', () => {
  const stations: [number, number, string, string][] = [0, 1, 2, 3, 4].map((i) => [LON0 + i * 1000, LAT0 + 1000, `s${i}`, `駅${i}`]);
  const transit: TransitData = {
    busWays: [], busRoutes: [], railNodes: stations, railEdges: [0, 1, 1, 2, 2, 3, 3, 4], railShapes: [[], [], [], []],
    railLines: [[0, 1, 1], [2, 1, 1]],
  };
  const net = buildNetwork(oneNode, transit, []);
  assert.deepEqual(transferStations(net, [0, 1, 2, 3, 4]), [2]);
  assert.deepEqual(transferStations(net, [0, 1, 2]), []);
  assert.deepEqual(transferStations(net, [2, 3, 4]), []);
});

// 実際のデータ(八王子市とまわりの市)
const read = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const spots = read('data/spots.json').spots as { id: string; name: string; lat: number; lon: number }[];
const net = buildNetwork(read('public/route/roads.json'), read('public/route/transit.json'), spots);
const spot = (name: string) => spots.find((s) => s.name === name)!;
const MIN = 60_000;
const ALL = new Set<PassMode>(['train', 'bus', 'bike', 'car', 'walk']);

test('豊田駅 → 東京工科大学前(35分): 電車で八王子まで行ってバス、が候補に出る', () => {
  const r = inferSegment(net, { ...spot('豊田'), t: 0 }, { ...spot('東京工科大学前'), t: 35 * MIN });
  assert.equal(r.kind, 'ask');
  if (r.kind !== 'ask') return;
  const list = listPatterns(r.options, ALL, 35 * MIN);
  assert.ok(list.length <= 5);
  assert.ok(list.some((p) => p.modes.join() === 'train,bus' && p.stops.some((s) => s.name === '八王子')), list.map((p) => p.title).join(' / '));
  // 推測の先頭は、電車とバスの組み合わせ
  assert.equal(r.options[0].modes.join(), 'train,bus');
});

test('選んだ乗り物だけで行ける道に絞る。1つも無い乗り物の組み合わせは空', () => {
  const r = inferSegment(net, { ...spot('豊田'), t: 0 }, { ...spot('東京工科大学前'), t: 35 * MIN });
  if (r.kind !== 'ask') throw new Error(r.kind);
  assert.ok(listPatterns(r.options, new Set<PassMode>(['bike']), 35 * MIN).every((p) => p.modes.join() === 'bike'));
  assert.equal(listPatterns(r.options, new Set<PassMode>(), 35 * MIN).length, 0);
});

test('近い移動(直線5km未満)は、差がはっきりしていれば聞かない。遠い移動でも、間に合わなければ何も付けない', () => {
  assert.equal(inferSegment(net, { ...spot('八王子'), t: 0 }, { ...spot('西八王子'), t: 10 * MIN }).kind, 'route');
  assert.equal(inferSegment(net, { ...spot('八王子'), t: 0 }, { ...spot('西八王子'), t: 23 * MIN }).kind, 'route');
  assert.equal(inferSegment(net, { ...spot('豊田'), t: 0 }, { ...spot('東京工科大学前'), t: 5 * MIN }).kind, 'none');
});

test('電車に乗って降りた駅から、さらにバスに乗る経路(駅にいるのに遠回り)は出さない', () => {
  const r = inferSegment(net, { ...spot('西八王子'), t: 0 }, { ...spot('南大沢駅'), t: 50 * MIN });
  if (r.kind !== 'ask') throw new Error(r.kind);
  const to = spot('南大沢駅');
  for (const p of r.options.filter((x) => x.modes.join() === 'train,bus')) {
    // バスで駅へ着いたあと電車に乗る形は残してよいが、電車で南大沢駅の近くを通り過ぎてからバスに乗る形は出さない
    const last = p.stops[p.stops.length - 1];
    const d = Math.hypot((last.lat - to.lat) * 111320, (last.lon - to.lon) * 111320 * Math.cos(35.62 * Math.PI / 180));
    assert.ok(!(p.sub.startsWith('電車') && d < 800), p.title);
  }
});

test('近い移動でも、いちばん速い候補よりずっと長く閉じていたら聞く(待ち・寄り道で時間では決められない)', () => {
  const from = { ...spot('豊田'), t: 0 }, to = spot('八王子');
  assert.equal(inferSegment(net, from, { ...to, t: 15 * MIN }).kind, 'route');
  for (const min of [60, 120, 300]) {
    const r = inferSegment(net, from, { ...to, t: min * MIN });
    assert.equal(r.kind, 'ask', `${min}分`);
    if (r.kind === 'ask') assert.ok(r.options.some((p) => p.modes.includes('train')), `${min}分に電車の候補がある`);
  }
});

test('長く閉じていたら、最初の推測は待った分だけ遅い乗り物に寄らず、電車・バスの早いものになる', () => {
  for (const min of [125, 150, 300]) {
    const r = inferSegment(net, { ...spot('豊田'), t: 0 }, { ...spot('東京工科大学前'), t: min * MIN });
    assert.equal(r.kind, 'ask');
    if (r.kind !== 'ask') return;
    assert.equal(r.options[0].modes.join(), 'train,bus', `${min}分の先頭`);
    assert.ok(listPatterns(r.options, ALL, min * MIN).some((p) => p.modes.join() === 'train,bus'));
  }
});

test('近い移動でも、候補の差が5分未満で通る場所が違うときは聞く(数分の違いで結果が変わるため)', () => {
  // 八王子 → 西八王子は、16〜20分に電車とバスの境目がある
  for (const min of [17, 19]) assert.equal(inferSegment(net, { ...spot('八王子'), t: 0 }, { ...spot('西八王子'), t: min * MIN }).kind, 'ask', `${min}分`);
});

test('近い移動で長く閉じていても、候補の通る場所がほぼ同じなら聞かない(選んでも変わらないため)', () => {
  for (const min of [45, 90, 180]) {
    assert.equal(inferSegment(net, { ...spot('片倉台'), t: 0 }, { ...spot('とりよせ公園'), t: min * MIN }).kind, 'route', `${min}分`);
  }
});
