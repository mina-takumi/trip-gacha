import { CONFIG } from './config.ts';
import { localDate } from './walk.ts';
import type { SaveData } from './store.ts';

/** ある日の、かけらをもらえる km */
export interface DayKm { date: string; km: number }

/**
 * 移動距離でもらえるかけらの、配った記録。
 * paid: 移動距離の対象日(walk.distanceDate)に、もう配った km。owed: 前の日までの、まだ配っていない km。
 * 端末だけで使う(サーバーには送らない・サーバーの記録を選んでも変えない)
 */
export interface WalkShardsState { paid: DayKm; owed: DayKm[] }

export const emptyWalkShards = (): WalkShardsState => ({ paid: { date: '', km: 0 }, owed: [] });

type Holder = Pick<SaveData, 'walk' | 'walkShards'>;

/** 1日の移動距離(m)から、もらえる km。上限までに抑え、1km未満の端数は切り捨て、無料の分を引く */
export function earnedKm(distanceM: number): number {
  const km = Math.floor(Math.min(Math.max(distanceM, 0), CONFIG.walkShardMaxKm * 1000) / 1000);
  return Math.max(0, km - CONFIG.walkShardFreeKm);
}

const addKm = (list: DayKm[], date: string, km: number): DayKm[] =>
  list.some((e) => e.date === date) ? list.map((e) => (e.date === date ? { date, km: e.km + km } : e)) : [...list, { date, km }];

/**
 * 日付が変わっていたら、前の日のまだ配っていない分を owed に移す。同じ状態で何度呼んでも結果は同じ。
 * 距離は日付が変わった最初の位置で0に戻るので、その前に(位置を受け取るとき・開いたとき)呼ぶ
 */
export function settleWalkShards<T extends Holder>(data: T, now: number): T {
  const { walk, walkShards: ws } = data;
  if (!walk.distanceDate || walk.distanceDate >= localDate(now)) return data;
  const earned = earnedKm(walk.dailyDistanceM);
  const paid = ws.paid.date === walk.distanceDate ? ws.paid.km : 0;
  if (earned - paid <= 0) return data;
  return { ...data, walkShards: { paid: { date: walk.distanceDate, km: earned }, owed: addKm(ws.owed, walk.distanceDate, earned - paid) } };
}

export interface WalkShardsDue { items: DayKm[]; km: number; shards: number }

/** 今、配れる分(前の日までと、今日の分)。開いたときの知らせに使う */
export function dueWalkShards(data: Holder, now: number): WalkShardsDue {
  const s = settleWalkShards(data, now);
  const items = s.walkShards.owed.filter((e) => e.km > 0);
  const today = localDate(now);
  if (s.walk.distanceDate === today) {
    const paid = s.walkShards.paid.date === today ? s.walkShards.paid.km : 0;
    const t = earnedKm(s.walk.dailyDistanceM) - paid;
    if (t > 0) items.push({ date: today, km: t });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : 1));
  const km = items.reduce((sum, e) => sum + e.km, 0);
  return { items, km, shards: km * CONFIG.walkShardsPerKm };
}

/**
 * 知らせた分(offer)を配る。知らせたあとに増えた分は含めない(次に開いたときに出す)。
 * 記録にある分より多くは配らない。配ったかけらの数も返す
 */
export function claimWalkShards<T extends Holder & Pick<SaveData, 'shards'>>(data: T, now: number, offer: DayKm[]): { data: T; shards: number } {
  const s = settleWalkShards(data, now);
  const today = localDate(now);
  let { paid, owed } = s.walkShards;
  let km = 0;
  for (const it of offer) {
    if (it.km <= 0) continue;
    const entry = owed.find((e) => e.date === it.date);
    if (entry) {
      const take = Math.min(it.km, entry.km);
      owed = owed.map((e) => (e === entry ? { date: e.date, km: e.km - take } : e)).filter((e) => e.km > 0);
      km += take;
    } else if (it.date === today && s.walk.distanceDate === today) {
      const base = paid.date === today ? paid.km : 0;
      const take = Math.min(it.km, earnedKm(s.walk.dailyDistanceM) - base);
      if (take <= 0) continue;
      paid = { date: today, km: base + take };
      km += take;
    }
  }
  const shards = km * CONFIG.walkShardsPerKm;
  return { data: { ...s, shards: s.shards + shards, walkShards: { paid, owed } }, shards };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const dayKm = (v: unknown, minKm: number): DayKm | null =>
  isObj(v) && typeof v.date === 'string' && typeof v.km === 'number' && Number.isInteger(v.km) && v.km >= minKm ? { date: v.date, km: v.km } : null;

/** 記録(書き出したファイル・端末の保存)から読む。無い・形が違えば空として読む(古い記録も読めるように) */
export function parseWalkShards(v: unknown): WalkShardsState {
  if (!isObj(v)) return emptyWalkShards();
  const paid = dayKm(v.paid, 0) ?? { date: '', km: 0 };
  const owed = Array.isArray(v.owed) ? v.owed.flatMap((e) => { const d = dayKm(e, 1); return d ? [d] : []; }) : [];
  return { paid, owed };
}
