import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimWalkShards, dueWalkShards, earnedKm, emptyWalkShards, parseWalkShards, settleWalkShards } from '../src/walk-shards.ts';
import { emptySave, exportJson, parseSave, type SaveData } from '../src/store.ts';
import { emptyWalk, localDate } from '../src/walk.ts';
import { mergeSaves, toRemoteJson } from '../src/cloud-merge.ts';

const NOON = new Date(2026, 11, 2, 12, 0, 0).getTime(); // 2026-12-02 12:00
const NEXT = new Date(2026, 11, 3, 8, 0, 0).getTime(); // 翌日の朝
const D1 = localDate(NOON);
const D2 = localDate(NEXT);
const KM = 1000;

/** その日(t)に、距離 m を歩いた記録 */
const walked = (m: number, t = NOON): SaveData => ({ ...emptySave(), walk: { ...emptyWalk(), dailyDistanceM: m, distanceDate: localDate(t) } });

test('15kmまでは0、超えた1kmごとに1。1km未満の端数は切り捨て', () => {
  assert.equal(earnedKm(0), 0);
  assert.equal(earnedKm(15 * KM), 0);
  assert.equal(earnedKm(15.99 * KM), 0);
  assert.equal(earnedKm(16 * KM), 1);
  assert.equal(earnedKm(17.5 * KM), 2);
  assert.equal(earnedKm(-5), 0);
});

test('50kmで頭打ち(乗り物で大量に稼げない)', () => {
  assert.equal(earnedKm(50 * KM), 35);
  assert.equal(earnedKm(80 * KM), 35);
  assert.equal(earnedKm(500 * KM), 35);
});

test('今日の分は1kmあたり2個で数える', () => {
  const due = dueWalkShards(walked(17.5 * KM), NOON);
  assert.deepEqual(due.items, [{ date: D1, km: 2 }]);
  assert.equal(due.shards, 4);
  assert.equal(dueWalkShards(walked(15 * KM), NOON).shards, 0);
  assert.equal(dueWalkShards(walked(80 * KM), NOON).shards, 70);
});

test('受け取ると、かけらが増え、同じ分は二度出ない', () => {
  const d = walked(20 * KM);
  const due = dueWalkShards(d, NOON);
  const r = claimWalkShards(d, NOON, due.items);
  assert.equal(r.shards, 10);
  assert.equal(r.data.shards, 10);
  assert.equal(dueWalkShards(r.data, NOON).shards, 0);
  // 続けて歩いて22kmになったら、増えた2km分だけ
  const more = { ...r.data, walk: { ...r.data.walk, dailyDistanceM: 22 * KM } };
  const due2 = dueWalkShards(more, NOON);
  assert.deepEqual(due2.items, [{ date: D1, km: 2 }]);
  assert.equal(claimWalkShards(more, NOON, due2.items).data.shards, 14);
});

test('知らせたあとに増えた分は、そのとき配らない(次に開いたときに出る)', () => {
  const d = walked(20 * KM);
  const offer = dueWalkShards(d, NOON).items; // 5km分を知らせた
  const grown = { ...d, walk: { ...d.walk, dailyDistanceM: 30 * KM } }; // 受け取る前に15km分になった
  const r = claimWalkShards(grown, NOON, offer);
  assert.equal(r.shards, 10, '知らせた5km分だけ');
  const left = dueWalkShards(r.data, NOON);
  assert.deepEqual(left.items, [{ date: D1, km: 10 }], '残りの10km分は次に出る');
});

test('前の日の分は、日付が変わっても失われず、次に開いたときに出る', () => {
  const d = walked(23 * KM); // 夜に23km歩いて、受け取らずに閉じた
  const next = dueWalkShards(d, NEXT); // 翌朝に開いた(距離はまだ前の日のまま)
  assert.deepEqual(next.items, [{ date: D1, km: 8 }]);
  assert.equal(next.shards, 16);
  // 位置が来て距離が0に戻っても、前の日の分は残る
  const settled = settleWalkShards(d, NEXT);
  const reset = { ...settled, walk: { ...emptyWalk(), distanceDate: D2, dailyDistanceM: 0 } };
  assert.deepEqual(dueWalkShards(reset, NEXT).items, [{ date: D1, km: 8 }]);
  assert.equal(claimWalkShards(reset, NEXT, dueWalkShards(reset, NEXT).items).data.shards, 16);
});

test('前の日の分と今日の分を、日付ごとに並べて出す', () => {
  const settled = settleWalkShards(walked(18 * KM), NEXT);
  const today = { ...settled, walk: { ...emptyWalk(), distanceDate: D2, dailyDistanceM: 17 * KM } };
  const due = dueWalkShards(today, NEXT);
  assert.deepEqual(due.items, [{ date: D1, km: 3 }, { date: D2, km: 2 }]);
  assert.equal(due.shards, 10);
});

test('日付をまたぐ整理は、何度やっても同じ(二重に足さない)', () => {
  const once = settleWalkShards(walked(23 * KM), NEXT);
  const twice = settleWalkShards(once, NEXT);
  assert.deepEqual(twice.walkShards, once.walkShards);
  assert.equal(dueWalkShards(twice, NEXT).km, 8);
});

test('前の日の分を受け取ってから日付をまたいでも、もう一度出ない', () => {
  const d = walked(23 * KM);
  const r = claimWalkShards(d, NOON, dueWalkShards(d, NOON).items); // 夜に受け取った
  assert.equal(r.data.shards, 16);
  assert.equal(dueWalkShards(r.data, NEXT).shards, 0);
  assert.equal(dueWalkShards(settleWalkShards(r.data, NEXT), NEXT).shards, 0);
});

test('日付をまたぐ受け取りでも、知らせた分だけ配る', () => {
  const d = walked(20 * KM);
  const offer = dueWalkShards(d, NOON).items; // 23:59に知らせた
  const r = claimWalkShards(d, NEXT, offer); // 0:01に押した
  assert.equal(r.shards, 10);
  assert.equal(dueWalkShards(r.data, NEXT).shards, 0);
});

test('記録にある分より多くは配らない', () => {
  const d = walked(17 * KM);
  const r = claimWalkShards(d, NOON, [{ date: D1, km: 99 }, { date: '2020-01-01', km: 5 }]);
  assert.equal(r.shards, 4);
});

test('古い記録(walkShards が無い)も読め、空として扱う。書き出しにも入る', () => {
  const old = JSON.parse(exportJson(emptySave()));
  delete old.walkShards;
  assert.deepEqual(parseSave(JSON.stringify(old)).walkShards, emptyWalkShards());
  const d = settleWalkShards(walked(23 * KM), NEXT);
  assert.deepEqual(parseSave(exportJson(d)).walkShards, d.walkShards);
  assert.deepEqual(parseWalkShards({ paid: { date: 1, km: 'x' }, owed: [{ date: 'a', km: 0 }, { date: 'b', km: 2 }, 3] }), { paid: { date: '', km: 0 }, owed: [{ date: 'b', km: 2 }] });
});

test('サーバーには送らず、合わせるときも端末の分のまま', () => {
  const local = settleWalkShards(walked(23 * KM), NEXT);
  assert.ok(local.walkShards.owed.length > 0);
  assert.deepEqual(JSON.parse(toRemoteJson(local)).walkShards, emptyWalkShards());
  const remote = { ...emptySave(), shards: 50, totalSpins: 9 };
  const merged = mergeSaves(local, remote, 1, 2, NEXT);
  assert.deepEqual(merged.walkShards, local.walkShards);
});
