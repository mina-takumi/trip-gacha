import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forget, learn, nearSpotId, needsRecheck, parseUsual, routeKey, signature, usedAuto, usualFor, type UsualRoutes } from '../src/usual-routes.ts';
import { emptySave, exportJson, load, parseSave, save, type StorageLike } from '../src/store.ts';
import { toRemoteJson } from '../src/cloud-merge.ts';

const KEY = routeKey('a', 'b');

test('同じ経路を3回続けて選ぶと、いつもの道になる。2回ではならない', () => {
  let r = learn({}, KEY, 'x', 1);
  assert.equal(usualFor(r, KEY), null);
  r = learn(r, KEY, 'x', 2);
  assert.equal(usualFor(r, KEY), null);
  r = learn(r, KEY, 'x', 3);
  assert.equal(usualFor(r, KEY)?.sig, 'x');
});

test('違う経路を選ぶと、その経路から数え直す(間違いを1回選んでも覚えない)', () => {
  let r = learn(learn(learn({}, KEY, 'x', 1), KEY, 'x', 2), KEY, 'x', 3);
  r = learn(r, KEY, 'y', 4);
  assert.equal(usualFor(r, KEY), null);
  assert.equal(r[KEY].count, 1);
});

test('覚える組は上限まで。超えたら古いものから消える', () => {
  let r = {};
  for (let i = 0; i < 40; i++) r = learn(r, `s${i}>t${i}`, 'x', i);
  assert.equal(Object.keys(r).length, 30);
  assert.ok(!('s0>t0' in r) && 's39>t39' in r);
});

test('出発・到着の近くに駅・バス停が無ければ覚えない(null)。あればいちばん近いもの', () => {
  const spots = [{ id: 'near', lat: 35.0, lon: 139.0 }, { id: 'far', lat: 35.0, lon: 139.01 }];
  assert.equal(nearSpotId(spots, { lat: 35.0003, lon: 139.0 }), 'near');
  assert.equal(nearSpotId(spots, { lat: 35.05, lon: 139.0 }), null);
});

test('経路の名前は、題名と説明から作る', () => {
  assert.equal(signature({ title: '電車で八王子へ', sub: '電車 → 徒歩' }), '電車で八王子へ|電車 → 徒歩');
});

test('消す。壊れた記録は捨てる', () => {
  const r = learn({}, KEY, 'x', 1);
  assert.deepEqual(forget(r, KEY), {});
  assert.deepEqual(parseUsual({ ok: { sig: 'x', count: 3, t: 1 }, bad: { sig: 1 }, neg: { sig: 'x', count: 0, t: 1 } }), { ok: { sig: 'x', count: 3, auto: 0, t: 1 } });
  assert.deepEqual(parseUsual(null), {});
  assert.deepEqual(parseUsual([]), {});
});

test('いつもの道は端末には保存されるが、書き出しファイルとサーバーの文字には入らない', () => {
  const data = { ...emptySave(), usualRoutes: learn({}, KEY, 'x', 1) };
  const mem = new Map<string, string>();
  const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
  save(storage, data);
  assert.deepEqual(load(storage).usualRoutes, data.usualRoutes);
  assert.deepEqual(parseSave(exportJson(data)).usualRoutes, {});
  assert.deepEqual(parseSave(toRemoteJson(data)).usualRoutes, {});
  assert.ok(!exportJson(data).includes('"x"'));
});

test('古い記録(usualRoutes が無い)も読め、空として扱う。保存した中に座標は無い', () => {
  const old = JSON.parse(exportJson(emptySave()));
  delete old.usualRoutes;
  assert.deepEqual(parseSave(JSON.stringify(old)).usualRoutes, {});
  const stored = JSON.stringify(learn({}, KEY, 'x', 1));
  assert.ok(!/lat|lon/.test(stored));
});

test('最初から選んである経路のまま決めた答えは半分に数える。押しっぱなしでは6回要る', () => {
  let r = {};
  for (let i = 0; i < 5; i++) r = learn(r, KEY, 'x', i, false);
  assert.equal(usualFor(r, KEY), null);
  r = learn(r, KEY, 'x', 6, false);
  assert.equal(usualFor(r, KEY)?.sig, 'x');
  // 選び直した答えは1。3回で足りる
  let t = {};
  for (let i = 0; i < 3; i++) t = learn(t, KEY, 'x', i, true);
  assert.ok(usualFor(t, KEY));
});

test('自動で決めた回数が続いたら聞き直す。聞いて同じ経路を選べば、また自動に戻る。違う経路なら外れる', () => {
  let r: UsualRoutes = {};
  for (let i = 0; i < 3; i++) r = learn(r, KEY, 'x', i);
  for (let i = 0; i < 4; i++) { assert.ok(!needsRecheck(usualFor(r, KEY)!)); r = usedAuto(r, KEY, 10 + i); }
  assert.equal(r[KEY].t, 13);
  r = usedAuto(r, KEY, 20);
  assert.ok(needsRecheck(usualFor(r, KEY)!));
  const same = learn(r, KEY, 'x', 30);
  assert.ok(!needsRecheck(usualFor(same, KEY)!) && same[KEY].auto === 0);
  assert.equal(usualFor(learn(r, KEY, 'y', 30), KEY), null);
});
