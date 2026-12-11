import { CONFIG, RARITIES } from './config.ts';
import type { CardRarity, Rarity } from './items.ts';
import { emptyWalk, localDate, type WalkState } from './walk.ts';
import { emptyWalkShards, parseWalkShards, type WalkShardsState } from './walk-shards.ts';
import { stationItemId } from './gacha.ts';
import { haversineDistanceM } from './geofence.ts';
import { emptyUsual, parseUsual, type UsualRoutes } from './usual-routes.ts';
import { addDiary, parseDiary, parseNotes, pruneNotes, type DiaryEntry, type DiaryNotes } from './diary.ts';

export const SCHEMA_VERSION = 1;
const KEY = 'trip-gacha:save';
/** ログインで、どちらの記録を残すか聞く途中の印 */
export const CLOUD_ASK_KEY = 'trip-gacha:cloud-ask';

export interface SaveData {
  schemaVersion: number;
  /** itemId -> 持っている数と、初めて手に入れた日時 */
  collection: Record<string, { count: number; firstAcquiredAt: number }>;
  /** spotId -> 最後に回した日時と回数 */
  spots: Record<string, { lastSpunAt: number; spinCount: number }>;
  /** spotId -> その駅の範囲内に最後にいた日時。回す権利の判定に使う(0.1.2 で追加。古い記録には無い) */
  visitedAt: Record<string, number>;
  /** spotId -> 範囲内に最後にいたときの、その日の移動距離。範囲の外で回すときはこの距離で確率を決める(0.1.10 で追加。古い記録には無い) */
  visitedDistanceM: Record<string, number>;
  shards: number;
  totalSpins: number;
  walk: WalkState;
  /** 最後に使えた位置と、そのときのその日の移動距離。閉じている間の通過を推測する区間の始まり(0.7.0 で追加。以下同じ) */
  lastFix: LastFix | null;
  /** spotId -> 通過(推測)で回す権利が付いた日時。visitedAt と同じなら、今の権利は通過で付いたもの */
  passedAt: Record<string, number>;
  /** 道すじが出なかった区間で付いた、バス停を回せる回数(その日のうち) */
  busPass: { date: string; count: number };
  /** 乗り物を聞いている途中の区間(答えるまで残す。日付が変わったら捨てる) */
  pending: PassSegment[];
  /** 日記。回した1回ごとの時刻と場所。直近の決まった日数分だけ残る(0.9.0 で追加。古い記録には無い) */
  diary: DiaryEntry[];
  /** 日記の、日付ごとの自分のコメント。その日が残す日数より古くなると消える(0.9.0 で追加) */
  diaryNotes: DiaryNotes;
  /** 駅を全部まわってかけらをもらった路線・市 → もらった日時(キーは line:… / city:…。0.10.0 で追加。古い記録には無い) */
  rewards: Record<string, number>;
  /** 友達のQRから集めた、まだ回していない駅(spotId)。週に1回、その中から1駅回すと空になる(0.11.0 で追加。古い記録には無い) */
  friendQueue: string[];
  /** 友達の駅を最後にまとめて回した週の月曜の日付(YYYY-MM-DD) */
  friendWeek: string;
  /** 友達の駅で手に入れた駅(spotId → 日時)。行った駅には数えない */
  friendCards: Record<string, number>;
  /** 15kmを超えた移動でもらえるかけらの、配った記録。端末だけで使う(0.15.0 で追加。古い記録には無い) */
  walkShards: WalkShardsState;
  /** いつもの道。座標は持たず、端末の中だけで使う(クラウド・書き出しには入れない) */
  usualRoutes: UsualRoutes;
}

export interface LastFix { lat: number; lon: number; t: number; distanceM: number }
/** 閉じている間の区間。addedM は、開き直した位置を受け取ったときに移動距離へもう足してある分(まっすぐの距離) */
export interface PassSegment { from: LastFix; to: { lat: number; lon: number; t: number }; addedM: number }

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const emptySave = (): SaveData => ({
  schemaVersion: SCHEMA_VERSION, collection: {}, spots: {}, visitedAt: {}, visitedDistanceM: {}, shards: 0, totalSpins: 0, walk: emptyWalk(),
  lastFix: null, passedAt: {}, busPass: { date: '', count: 0 }, pending: [], diary: [], diaryNotes: {}, rewards: {},
  friendQueue: [], friendWeek: '', friendCards: {}, walkShards: emptyWalkShards(), usualRoutes: emptyUsual(),
});

/** 端末に保存できるか(プライベートブラウズなどで使えないことがある) */
export function storageAvailable(storage: StorageLike | undefined): boolean {
  try {
    if (!storage) return false;
    storage.setItem(KEY + ':test', '1');
    storage.removeItem(KEY + ':test');
    return true;
  } catch {
    return false;
  }
}

export function load(storage: StorageLike): SaveData {
  try {
    const text = storage.getItem(KEY);
    return text ? parseSave(text) : emptySave();
  } catch {
    // 保存が壊れていても起動はする(上書きはしない。次に保存したときに置き換わる)
    return emptySave();
  }
}

export function save(storage: StorageLike, data: SaveData): void {
  storage.setItem(KEY, JSON.stringify(data));
}

/**
 * 書き出し・サーバー用の文字。友達やSNSに渡るおそれがあるので、位置の座標(最後にいた位置・閉じている間の区間・ならした現在地)と、
 * 端末の中だけのいつもの道は入れない。今日の移動距離やかけらを配った記録は入れる(読み込むときは、この端末のものを残す)
 */
export const exportJson = (data: SaveData): string => JSON.stringify({
  ...data, lastFix: null, pending: [], walk: { ...data.walk, smooth: null, anchor: null }, usualRoutes: emptyUsual(),
}, null, 1);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 書き出したファイルの中身を読む。形が違えば理由つきで Error を投げる(呼び出し側は今の記録を残す) */
export function parseSave(text: string): SaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('ファイルが JSON の形になっていません');
  }
  if (!isObj(raw)) throw new Error('記録の形が違います');
  if (raw.schemaVersion !== SCHEMA_VERSION) throw new Error('記録の版が違います');
  const { collection, spots, shards, totalSpins, walk } = raw;
  const visitedAt = raw.visitedAt ?? {};
  const visitedDistanceM = raw.visitedDistanceM ?? {};
  if (!isObj(collection) || !Object.values(collection).every((e) => isObj(e) && isNum(e.count) && e.count >= 1 && isNum(e.firstAcquiredAt))) {
    throw new Error('カードの記録が壊れています');
  }
  if (!isObj(spots) || !Object.values(spots).every((e) => isObj(e) && isNum(e.lastSpunAt) && isNum(e.spinCount))) {
    throw new Error('駅の記録が壊れています');
  }
  if (!isObj(visitedAt) || !Object.values(visitedAt).every(isNum)) throw new Error('駅に寄った記録が壊れています');
  if (!isObj(visitedDistanceM) || !Object.values(visitedDistanceM).every((v) => isNum(v) && v >= 0)) throw new Error('寄ったときの移動距離の記録が壊れています');
  if (!isNum(shards) || shards < 0 || !isNum(totalSpins) || totalSpins < 0) throw new Error('かけらか回した回数が壊れています');
  if (!isObj(walk) || !isNum(walk.dailyDistanceM) || typeof walk.distanceDate !== 'string') throw new Error('移動距離の記録が壊れています');
  const point = (v: unknown) => isObj(v) && isNum(v.lat) && isNum(v.lon) && isNum(v.accM) ? { lat: v.lat, lon: v.lon, accM: v.accM } : null;
  // 0.7.0 で足した項目は、無い・形が違うときは空として読む(古い書き出しファイルも読めるように)
  const fixOf = (v: unknown): LastFix | null => isObj(v) && isNum(v.lat) && isNum(v.lon) && isNum(v.t) && isNum(v.distanceM) ? { lat: v.lat, lon: v.lon, t: v.t, distanceM: v.distanceM } : null;
  const passedAt = isObj(raw.passedAt) && Object.values(raw.passedAt).every(isNum) ? raw.passedAt as Record<string, number> : {};
  const bp = raw.busPass;
  const busPass = isObj(bp) && typeof bp.date === 'string' && isNum(bp.count) && bp.count >= 0 ? { date: bp.date, count: bp.count } : { date: '', count: 0 };
  const pending = Array.isArray(raw.pending) ? raw.pending.flatMap((s: unknown) => {
    if (!isObj(s) || !isObj(s.to) || !isNum(s.addedM)) return [];
    const from = fixOf(s.from), to = s.to;
    return from && isNum(to.lat) && isNum(to.lon) && isNum(to.t) ? [{ from, to: { lat: to.lat, lon: to.lon, t: to.t }, addedM: s.addedM }] : [];
  }) : [];
  return {
    schemaVersion: SCHEMA_VERSION,
    collection: collection as SaveData['collection'],
    spots: spots as SaveData['spots'],
    visitedAt: visitedAt as SaveData['visitedAt'],
    visitedDistanceM: visitedDistanceM as SaveData['visitedDistanceM'],
    shards, totalSpins,
    walk: { dailyDistanceM: walk.dailyDistanceM, distanceDate: walk.distanceDate, smooth: point(walk.smooth), anchor: point(walk.anchor), lastFixAt: isNum(walk.lastFixAt) ? walk.lastFixAt : null },
    lastFix: fixOf(raw.lastFix), passedAt, busPass, pending, diary: parseDiary(raw.diary), diaryNotes: parseNotes(raw.diaryNotes),
    rewards: isObj(raw.rewards) && Object.values(raw.rewards).every(isNum) ? raw.rewards as Record<string, number> : {},
    friendQueue: Array.isArray(raw.friendQueue) && raw.friendQueue.every((v: unknown) => typeof v === 'string') ? raw.friendQueue as string[] : [],
    friendWeek: typeof raw.friendWeek === 'string' ? raw.friendWeek : '',
    friendCards: isObj(raw.friendCards) && Object.values(raw.friendCards).every(isNum) ? raw.friendCards as Record<string, number> : {},
    walkShards: parseWalkShards(raw.walkShards),
    usualRoutes: parseUsual(raw.usualRoutes),
  };
}

/** 前の位置から時間がたち、離れた所で開き直したか(同じ日のうちだけ)。そうなら閉じている間の通過を推測する */
export function isPassSegment(last: LastFix | null, fix: { lat: number; lon: number; t: number }): boolean {
  if (!last || fix.t - last.t < CONFIG.passMinGapMs || localDate(last.t) !== localDate(fix.t)) return false;
  return haversineDistanceM(last.lat, last.lon, fix.lat, fix.lon) >= CONFIG.passMinMoveM;
}

/**
 * 推測した道すじで通過した場所に、回す権利を付けた記録を返す。通過した時刻と移動距離は、道のりの割合で決める
 * (区間を始めたときの距離 + その場所までの道のり)。今日もっと後に範囲内にいた記録があれば、そちらを残す。
 * 推測した道のりは、まだ足していない分(addedM を引いた分)をその日の移動距離に足す
 */
export function applyPassRoute(data: SaveData, seg: PassSegment, lengthM: number, passes: { spotId: string; alongM: number }[]): SaveData {
  const visitedAt = { ...data.visitedAt }, visitedDistanceM = { ...data.visitedDistanceM }, passedAt = { ...data.passedAt };
  const span = seg.to.t - seg.from.t;
  for (const { spotId, alongM } of passes) {
    const t = Math.round(seg.from.t + span * Math.min(1, lengthM ? alongM / lengthM : 1));
    if ((visitedAt[spotId] ?? -Infinity) >= t) continue;
    visitedAt[spotId] = t;
    visitedDistanceM[spotId] = seg.from.distanceM + alongM;
    passedAt[spotId] = t;
  }
  const today = localDate(seg.to.t);
  const extra = Math.max(0, lengthM - seg.addedM);
  const walk = data.walk.distanceDate === today ? { ...data.walk, dailyDistanceM: data.walk.dailyDistanceM + extra } : data.walk;
  return { ...data, visitedAt, visitedDistanceM, passedAt, walk };
}

/** 道すじが出なかった区間で、バス停を回せる回数を足す */
export function applyPassCount(data: SaveData, now: number, count: number): SaveData {
  const date = localDate(now);
  const base = data.busPass.date === date ? data.busPass.count : 0;
  return { ...data, busPass: { date, count: base + count } };
}

/** 今日使える、通過したバス停の回数 */
export const busPassToday = (data: SaveData, now: number) => data.busPass.date === localDate(now) ? data.busPass.count : 0;

/** 通過したバス停の回数で1回回した結果を記録する。どのバス停かは決まっていないので、場所ごとの記録(待ち時間)は変えない */
export function applyBusPassSpin(data: SaveData, rarity: Rarity, itemId: string, now: number): { data: SaveData; result: SpinResult } | null {
  if (busPassToday(data, now) <= 0) return null;
  const r = applySpin(data, 'bus-pass', rarity, now, itemId);
  return { data: { ...r.data, spots: data.spots, busPass: { ...data.busPass, count: data.busPass.count - 1 } }, result: r.result };
}

/** あと何ミリ秒で回せるか。0 なら回せる。端末の時計が戻されて最後に回した日時が未来なら、回せることにする */
export function cooldownRemainingMs(data: SaveData, spotId: string, now: number): number {
  const last = data.spots[spotId]?.lastSpunAt;
  if (last == null || last > now) return 0;
  return Math.max(0, last + CONFIG.cooldownMs - now);
}

/** 範囲内にいる場所に「いた」と、そのときの移動距離を記録した新しい記録を返す。範囲内の場所がなければ同じ記録を返す */
export function markVisited(data: SaveData, spotIds: string[], now: number, distanceM: number): SaveData {
  if (spotIds.length === 0) return data;
  const visitedAt = { ...data.visitedAt };
  const visitedDistanceM = { ...data.visitedDistanceM };
  for (const id of spotIds) {
    visitedAt[id] = now;
    visitedDistanceM[id] = distanceM;
  }
  return { ...data, visitedAt, visitedDistanceM };
}

/**
 * 回すときの確率に使う移動距離。範囲内なら今の距離。範囲の外なら、今日その範囲を出たときの距離
 * (出たあとに歩いても、その場所の確率は上がらない)。記録が無ければ(0.1.9 までに寄った場所)今の距離
 */
export function spinDistanceM(data: SaveData, spotId: string, inside: boolean, currentM: number, now: number): number {
  if (inside) return currentM;
  const visited = data.visitedAt[spotId];
  const saved = data.visitedDistanceM[spotId];
  if (visited == null || saved == null || localDate(visited) !== localDate(now)) return currentM;
  return saved;
}

/**
 * 回す権利があるか。今日その駅の範囲内にいて、しかも最後に回してから待ち時間が終わった後にいたなら、ある(範囲の外でも回せる)。
 * 待ち時間の間に範囲内にいただけでは戻らない(回した直後はまだ範囲内にいるため、それで戻すと離れても回せてしまう)。
 * 端末の時計が戻されて最後に回した日時が未来なら、回したことがない扱いにする(cooldownRemainingMs と同じ)。
 */
export function hasTicket(data: SaveData, spotId: string, now: number): boolean {
  const visited = data.visitedAt[spotId];
  if (visited == null || localDate(visited) !== localDate(now)) return false;
  const last = data.spots[spotId]?.lastSpunAt;
  return last == null || last > now || visited >= last + CONFIG.cooldownMs;
}

export interface SpinResult {
  itemId: string;
  rarity: CardRarity;
  isNew: boolean;
  /** 増えたかけら。裏カードでは減った分がマイナスで入る */
  shardsGained: number;
}

/** 裏カードが出たあとのかけら。初めてなら0に、かぶりなら半分(端数は切り捨て)にする */
const shardsAfterSecret = (shards: number, owned: boolean) => owned ? Math.floor(shards / 2) : 0;

/** 回した結果を記録に反映した新しい記録を返す。itemId を省くと、その駅のカード */
export function applySpin(
  data: SaveData, spotId: string, rarity: CardRarity, now: number, itemId = stationItemId(spotId, rarity as Rarity),
): { data: SaveData; result: SpinResult } {
  const owned = data.collection[itemId];
  const shardsGained = rarity === 'SECRET'
    ? shardsAfterSecret(data.shards, !!owned) - data.shards
    : owned ? CONFIG.shardsFor[rarity] : 0;
  const spot = data.spots[spotId];
  return {
    data: {
      ...data,
      collection: { ...data.collection, [itemId]: owned ? { ...owned, count: owned.count + 1 } : { count: 1, firstAcquiredAt: now } },
      spots: { ...data.spots, [spotId]: { lastSpunAt: now, spinCount: (spot?.spinCount ?? 0) + 1 } },
      shards: data.shards + shardsGained,
      totalSpins: data.totalSpins + 1,
      diary: addDiary(data.diary, spotId, now),
      diaryNotes: pruneNotes(data.diaryNotes, now),
    },
    result: { itemId, rarity, isNew: !owned, shardsGained },
  };
}

/** 行ったことのある駅か。範囲内に入った記録があるか、その駅のカードを1枚でも持っている(記録を取り始める前に行った駅のため)。友達の駅で手に入れただけのカードは数えない */
export function hasVisited(data: SaveData, spotId: string): boolean {
  return data.visitedAt[spotId] != null || (data.friendCards[spotId] == null && RARITIES.some((r) => data.collection[stationItemId(spotId, r)]));
}

/** かけらで駅のガチャを回せるか */
export const canShardSpin = (data: SaveData, spotId: string) => hasVisited(data, spotId) && data.shards >= CONFIG.shardSpinCost;

/**
 * かけらで駅のガチャを回した結果を記録する。かけらを使い、カードは普通に回したときと同じく記録する(かぶればかけらが増える)。
 * 待ち時間・回す権利とは関係ないので、その駅の最後に回した時刻は変えない。回せないときは null
 */
export function applyShardSpin(data: SaveData, spotId: string, rarity: Rarity, now: number): { data: SaveData; result: SpinResult } | null {
  if (!canShardSpin(data, spotId)) return null;
  const r = applySpin({ ...data, shards: data.shards - CONFIG.shardSpinCost }, spotId, rarity, now);
  return { data: { ...r.data, spots: data.spots }, result: r.result };
}

export interface Spin { spotId: string; rarity: CardRarity; itemId: string }

/**
 * 何か所かをまとめて回した結果を、1か所ずつ順に回したのと同じように記録する(同じ回で同じカードが2回出たら2枚目はかぶり)。
 * 1か所引くたびに記録してから次を引く(drawFor にはその時点の記録を渡す)。前の場所で増減したかけらが、次の裏カードの確率に効くように
 */
export function applySpins(
  data: SaveData, spotIds: string[], now: number, drawFor: (data: SaveData, spotId: string) => Spin,
): { data: SaveData; results: (SpinResult & { spotId: string })[] } {
  const results: (SpinResult & { spotId: string })[] = [];
  for (const spotId of spotIds) {
    const s = drawFor(data, spotId);
    const r = applySpin(data, s.spotId, s.rarity, now, s.itemId);
    data = r.data;
    results.push({ ...r.result, spotId: s.spotId });
  }
  return { data, results };
}
