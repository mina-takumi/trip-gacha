// 書体はアプリに入れて配る(オフラインでも使えるように)。使った文字の分だけ読み込まれる
import '@fontsource/yusei-magic/400.css';
import '@fontsource/zen-maru-gothic/700.css';
import '@fontsource/zen-maru-gothic/900.css';
import './style.css';
import spotsJson from '../data/spots.json';
import { CONFIG, RARITIES } from './config.ts';
import { createGeofence, haversineDistanceM, type Fix } from './geofence.ts';
import { createCatalog, type Spot } from './items.ts';
import { drawRarity, metersToNextStep, pickCommon, secretChance, spotOdds, stationItemId } from './gacha.ts';
import { addFix, distanceToday, localDate } from './walk.ts';
import { claimWalkShards, dueWalkShards, settleWalkShards, type WalkShardsDue } from './walk-shards.ts';
import { diaryDays, setNote } from './diary.ts';
import {
  applyBusPassSpin, applyPassCount, applyPassRoute, applyShardSpin, applySpins, busPassToday, canShardSpin, cooldownRemainingMs, exportJson, hasTicket, isPassSegment, load, markVisited, parseSave, save, spinDistanceM, storageAvailable,
  type PassSegment, type SaveData, type Spin, type SpinResult, CLOUD_ASK_KEY,
} from './store.ts';
import { forget, learn, nearSpotId, needsRecheck, routeKey, signature, usedAuto, usualFor } from './usual-routes.ts';
import { buildNetwork, passCount, PASS_MODE_LABEL, type Inference, type LatLon, type Network, type PassMode, type Pattern } from './route.ts';
import { inferSegment, listPatterns } from './route-patterns.ts';
import { loadBaseRoads, routeMapSvg, type BaseRoads } from './ui/route-map.ts';
import { browserLocation, type GpsMode, type LocationSource } from './location.ts';
import { exportOnWeb, isShareCanceled } from './export-file.ts';
import { createMapView, type MapRanges, type MapView } from './ui/map.ts';
import { holdDistance, markLongRoll, playIntro, playSecretBurst, playSecretCard, playSpin, releaseDistance, syncDistance } from './ui/fx.ts';
import { km } from './ui/html.ts';
import { ICON_DEFS } from './ui/icons.ts';
import { allCardsSave } from './dev/all-cards.ts';
import { claimRewards, progressOf } from './progress.ts';
import { setBatch, applyFriendSpin, decodeQr, encodeQr, friendCandidates, friendStations, weekStart } from './friend.ts';
import qrcode from 'qrcode-generator';
import { cloudEnabled, openFirebase, POLICY_URL } from './cloud.ts';
import { isPristine } from './cloud-merge.ts';
import { createCloudSync, type CloudSync } from './cloud-sync.ts';
import {
  busDetailScreen, chooserSheet, cloudChoiceSheet, cloudDeleteSheet, cloudNewAccountSheet, cloudLoginSheet, detailScreen, diaryScreen, friendConfirmSheet, friendScanSheet, friendShowSheet, passRouteSheet, progressSheet, shardInfoSheet, howtoSheet, walkShardsSheet, shardSpinSheet, mainScreen, multiResultScreen, notesScreen, resultScreen, secretDetailScreen, settingsScreen, tabbar, zukanScreen, type UsualView,
  type CloudView, type RecordSummary, type Folds, type GeoStatus, type NearSpot, type SecretFace, type Tab, type ZukanTab,
} from './ui/screens.ts';

const VERSION = '0.19.0';

// 駅では駅のカード、バス停では共通のカードと、ごくまれに裏カード(バス停ごとに出る物が決まっている)が出る
const spots: Spot[] = spotsJson.spots.map(({ id, name, kind, lat, lon, city }) => ({ id, name, kind, lat, lon, city }));
const stations = spots.filter((s) => s.kind === 'station');
const busStops = spots.filter((s) => s.kind === 'bus_stop');
const catalog = createCatalog(spots);
const cards = catalog.stations;
const spotById = new Map(spots.map((s) => [s.id, s]));
const geofence = createGeofence(spots, {
  enterRadiusM: CONFIG.enterRadiusM, exitRadiusM: CONFIG.exitRadiusM, accuracyLimitM: CONFIG.accuracyLimitM,
});

const storageOk = storageAvailable(globalThis.localStorage);
// 開発中だけ: ?all で「全部集めた」画面を見る。端末の記録は読まず、書きもしない
const allCards = import.meta.env.DEV && new URLSearchParams(location.search).has('all');
// 開発中だけ: ?secret でバス停では必ず裏カードが出る(結果の画面を確かめる用)
const forceSecret = import.meta.env.DEV && new URLSearchParams(location.search).has('secret');

const state = {
  save: allCards ? allCardsSave(stations, catalog.common, busStops, catalog, Date.now())
    : storageOk ? load(localStorage) : load({ getItem: () => null, setItem() {}, removeItem() {} }),
  tab: 'main' as Tab,
  geo: 'starting' as GeoStatus,
  fix: null as Fix | null,
  accuracyM: null as number | null,
  gpsMode: null as GpsMode | 'sim' | null,
  /** 回した結果。1つなら今までの結果画面、2つ以上ならまとめて回した結果画面 */
  results: null as (SpinResult & { spotId: string })[] | null,
  /** まとめて回した結果で、大きく出しているカードの番号。null ならいちばん珍しい1枚 */
  resultPick: null as number | null,
  /** まとめて回して裏カードが混ざったとき、結果の画面から離れるまで見せずに残しておく裏カード */
  secretQueue: null as (SpinResult & { spotId: string })[] | null,
  /** バス停の「回す」を押したときの、1か所だけかまとめてかを選ぶシート */
  chooser: null as { spotId: string; count: number } | null,
  /** かけらで回す前にたずねている駅 */
  shardSpot: null as string | null,
  /** かけらの使い道を見せているか */
  shardInfo: false,
  /** 遊び方を見せているか */
  howto: false,
  /** 開いたときに知らせている、たくさん移動してもらえるかけら(知らせたあとに増えた分は含めない) */
  walkOffer: null as WalkShardsDue | null,
  /** 設定の「その他」を開いているか */
  more: false,
  /** 自分のQRを見せているか・友達のQRを読んでいるか・友達の駅をまとめて回す前にたずねているか */
  friendShow: false,
  friendScan: false,
  friendConfirm: false,
  /** ログインの前の注意書き・サーバーの記録を消す前の確認を出しているか */
  cloudLogin: false,
  cloudDelete: false,
  /** 残す記録を選んで、消える方を確かめているときの選んだ側 */
  cloudChoiceStep: null as 'server' | 'device' | 'fresh' | null,
  /** 達成率で押した路線・市(line:… / city:…) */
  progDetail: null as string | null,
  zukanTab: 'station' as ZukanTab,
  diaryDate: null as string | null,
  diaryEditing: false,
  /** 図鑑で開いているもの。駅なら spotId、バス停カード・裏カードなら itemId(common:... / secret:...) */
  detailId: null as string | null,
  showNotes: false,
  pendingImport: null as { data: SaveData; fileName: string } | null,
  toast: null as string | null,
  /** 閉じている間の遠い移動で、通った道を聞いている区間。options は候補、on は使ったとする乗り物、sel は選んでいる候補(options の番号。無ければ -1) */
  passAsk: null as { seg: PassSegment; options: Pattern[]; on: Set<PassMode>; sel: number; touched: boolean } | null,
};

// ベータ版だけ: 推測した道すじを地図に描く(確かめ用)。描くかどうかと、今日の道すじは記録とは別に置く
const PASS_LINES_KEY = 'trip-gacha:pass-lines';
const PASS_DRAW_KEY = 'trip-gacha:pass-draw';
const readLocal = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
};
const writeLocal = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 覚えられなくても遊びは続ける
  }
};
let drawPassLines = readLocal<boolean>(PASS_DRAW_KEY, true);
let passLines = readLocal<{ date: string; lines: LatLon[][] }>(PASS_LINES_KEY, { date: '', lines: [] });
let passLinesShown = '';

// ベータ版だけ: 閉じている間の通過が働いたかを、設定で見られるように書き残す(位置そのものは残さない)
const PASS_LOG_KEY = 'trip-gacha:pass-log';
let passLogLines = readLocal<string[]>(PASS_LOG_KEY, []);
function passLog(text: string): void {
  const d = new Date();
  const hm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  passLogLines = [`${hm} ${text}`, ...passLogLines].slice(0, 80);
  writeLocal(PASS_LOG_KEY, passLogLines);
}
/** 開いた直後・表に戻った直後の、何回分の位置を書き残すか */
let logFixes = 3;
passLog('アプリを起動');
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    passLog('表に戻った');
    logFixes = 3;
    markLongRoll();
    offerWalkShards();
  } else {
    passLog('裏に回った・画面を消した');
  }
});

// ホームの開け閉めと「遊び方を見たか」も見た目の話なので、記録とは別に置く
const FOLDS_KEY = 'trip-gacha:folds';
const HOWTO_KEY = 'trip-gacha:howto-seen';
const folds: Folds = { odds: false, friend: true, ...readLocal<Partial<Folds>>(FOLDS_KEY, {}) };
state.howto = !allCards && !readLocal<boolean>(HOWTO_KEY, false);

// 地図の範囲の表示は見た目の好みなので、記録(書き出すJSON)とは別に置く
const RANGES_KEY = 'trip-gacha:map-ranges';
const mapRanges: MapRanges = (() => {
  const ranges = { station: true, bus: false };
  try {
    const saved = JSON.parse(localStorage.getItem(RANGES_KEY) ?? 'null');
    if (typeof saved?.station === 'boolean') ranges.station = saved.station;
    if (typeof saved?.bus === 'boolean') ranges.bus = saved.bus;
  } catch {
    // 読めなければ最初の状態のまま
  }
  return ranges;
})();

const rangeLabel = (kind: keyof MapRanges) => `${kind === 'station' ? '駅' : 'バス停'}の範囲 ${mapRanges[kind] ? 'オン' : 'オフ'}`;

function toggleRange(kind: keyof MapRanges): void {
  mapRanges[kind] = !mapRanges[kind];
  try {
    localStorage.setItem(RANGES_KEY, JSON.stringify(mapRanges));
  } catch {
    // 覚えられなくても、今の表示は切り替える
  }
  mapView?.setRanges(mapRanges);
  for (const b of document.querySelectorAll<HTMLElement>('[data-act="map-range"]')) {
    b.setAttribute('aria-pressed', String(mapRanges[b.dataset.kind as keyof MapRanges]));
    b.textContent = rangeLabel(b.dataset.kind as keyof MapRanges);
  }
}

/** 駅を全部まわった路線・市があれば、かけらを配って知らせる(記録を保存するたびに見る) */
function settleRewards(): void {
  if (allCards) return;
  const claim = claimRewards(state.save, stations, Date.now());
  if (!claim) return;
  state.save = claim.data;
  showToast(claim.message);
}

// ---------- ログインとサーバーへの保存(任意。公開している場所だけ) ----------
let cloud: CloudSync | null = null;
const SAVED_AT_KEY = 'trip-gacha:saved-at';
const cloudView = (): CloudView | null => {
  if (!cloud) return null;
  const v = cloud.view();
  return { signedIn: !!v.user, email: v.user?.email ?? null, state: v.state, syncedAt: v.syncedAt, error: v.error };
};

const cardTotal = (data: SaveData) => Object.keys(data.collection).filter((id) => id.startsWith('station:') || id.startsWith('common:')).length;

/** ログインで記録が違ったときの、残す記録を選ぶ窓。出さないときは空 */
function choiceSheet(): string {
  const v = cloud?.view();
  if (!v?.choice) return '';
  const summary = (data: SaveData, savedAt: number): RecordSummary => ({ cards: cardTotal(data), shards: data.shards, spins: data.totalSpins, savedAt });
  const c = v.choice;
  const busy = v.state === 'syncing';
  if (c.kind === 'empty') return cloudNewAccountSheet(summary(c.local, c.localSavedAt), state.cloudChoiceStep === 'fresh' ? 'fresh' : null, busy);
  return cloudChoiceSheet(summary(c.remote, c.remoteSavedAt), summary(c.local, c.localSavedAt), state.cloudChoiceStep === 'fresh' ? null : state.cloudChoiceStep, busy);
}

function persist(fromImport = false): void {
  settleRewards();
  if (!storageOk || allCards) return;
  try {
    save(localStorage, state.save);
    cloud?.changed({ keepSavedAt: fromImport });
  } catch {
    // 容量不足などで保存できなくても遊びは続ける(起動時の警告はできないので、ここでは黙る)
  }
}

// ---------- 画面の組み立て ----------
const app = document.getElementById('app')!;
app.innerHTML = `${ICON_DEFS}<div class="bar4" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  <main class="screen" id="screen"></main>
  <section class="map-screen" id="map-screen" hidden>
    <div id="map"></div>
    <div class="map-tools">
      <button class="range-btn help" data-act="map-help" aria-expanded="false" aria-controls="map-msg" aria-label="地図の見方">?</button>
      <button class="range-btn station" data-act="map-range" data-kind="station" aria-pressed="${mapRanges.station}">${rangeLabel('station')}</button>
      <button class="range-btn bus" data-act="map-range" data-kind="bus" aria-pressed="${mapRanges.bus}">${rangeLabel('bus')}</button>
      <button class="range-btn center" data-act="map-center">現在地へ</button>
      <div class="map-msg panel" id="map-msg" hidden></div>
    </div>
  </section>
  <nav class="tabbar" id="tabbar"></nav>
  <div id="toast"></div>
  <div id="sheet"></div>`;
const screenEl = document.getElementById('screen')!;
const mapScreenEl = document.getElementById('map-screen')!;
const tabbarEl = document.getElementById('tabbar')!;
const toastEl = document.getElementById('toast')!;
const sheetEl = document.getElementById('sheet')!;
let mapView: MapView | null = null;
let onMapTap: ((lat: number, lon: number) => void) | undefined;
/** 図鑑でカードを開く前の位置。戻ったときに同じ場所を出す(結果画面から開いたときは null) */
let zukanScrollY: number | null = null;
if (allCards) document.body.insertAdjacentHTML('beforeend', '<div class="sim-badge all">全部集めた(保存しない)</div>');

/**
 * 回せる駅・バス停かどうか。待ち時間が終わっていて、権利があるか、いま範囲内にいる。
 * 範囲内なら、待ち時間が終わってから次に位置を取るまで(最長15秒)の間も押せる
 */
function canSpin(spotId: string, now: number, inside: Set<string>): boolean {
  return cooldownRemainingMs(state.save, spotId, now) === 0 && (hasTicket(state.save, spotId, now) || inside.has(spotId));
}

/** 今日の回す権利がある場所と、いま範囲内にいる場所(待ち時間中ならその残りを出す)。回せる場所を先に、待ち時間の短い順、近い順 */
function ticketSpots(now: number): NearSpot[] {
  const fix = state.fix;
  const inside = new Set(geofence.insideStopIds());
  return spots
    .filter((spot) => hasTicket(state.save, spot.id, now) || inside.has(spot.id))
    .map((spot) => ({
      spot, badge: spot.kind === 'station' ? cards[spot.id].number : 'バス',
      distanceM: fix ? haversineDistanceM(fix.lat, fix.lon, spot.lat, spot.lon) : null,
      remainingMs: cooldownRemainingMs(state.save, spot.id, now),
      passed: state.save.passedAt[spot.id] != null && state.save.passedAt[spot.id] === state.save.visitedAt[spot.id],
    }))
    .sort((a, b) => a.remainingMs - b.remainingMs || (a.distanceM ?? 0) - (b.distanceM ?? 0));
}

/** 地図でバス停をタップしたときの状態。ホームの「回せる場所」と同じ決まりで見る */
function busStatus(spotId: string): string {
  const now = Date.now();
  const remainingMs = cooldownRemainingMs(state.save, spotId, now);
  if (remainingMs > 0) return `待ち時間 あと${Math.ceil(remainingMs / 60000)}分`;
  return canSpin(spotId, now, new Set(geofence.insideStopIds())) ? 'いま回せる' : `${CONFIG.enterRadiusM}m以内に入ると回せる`;
}

function nearestSpot() {
  if (!state.fix) return null;
  let best: { spot: Spot; distanceM: number } | null = null;
  for (const spot of spots) {
    const d = haversineDistanceM(state.fix.lat, state.fix.lon, spot.lat, spot.lon);
    if (!best || d < best.distanceM) best = { spot, distanceM: d };
  }
  return best;
}

/** 裏カードには番号がないので、番号の欄は「???」 */
function secretFace(itemId: string): SecretFace {
  const c = catalog.describe(itemId)!;
  return { itemId, name: c.name, number: '???', art: c.art };
}

/** 持っている裏カード(手に入れた順) */
const ownedSecrets = (): SecretFace[] => Object.entries(state.save.collection)
  .filter(([id]) => id.startsWith('secret:') && catalog.describe(id))
  .sort(([, a], [, b]) => a.firstAcquiredAt - b.firstAcquiredAt)
  .map(([id]) => secretFace(id));

const ownedSpotIds = () => new Set(stations.filter((s) => RARITIES.some((r) => state.save.collection[stationItemId(s.id, r)])).map((s) => s.id));

function screenHtml(now: number): string {
  if (state.results) {
    const faceOf = (r: SpinResult & { spotId: string }) => r.itemId.startsWith('station:') ? cards[r.spotId]
      : r.rarity === 'SECRET' ? secretFace(r.itemId) : catalog.common.find((c) => c.itemId === r.itemId)!;
    // 裏カードを残している間は、かけらの数も裏カードが出る前の数で見せる
    const hold = !!state.secretQueue;
    const shards = state.save.shards - (state.secretQueue ?? []).reduce((n, r) => n + r.shardsGained, 0);
    if (state.results.length > 1) {
      return multiResultScreen(state.results.map((r) => ({ face: faceOf(r), rarity: r.rarity, isNew: r.isNew, shardsGained: r.shardsGained })), shards, state.resultPick, hold);
    }
    const r = state.results[0];
    return resultScreen(faceOf(r), r.rarity, r.itemId.startsWith('station:'), r.isNew, r.shardsGained, shards, hold);
  }
  switch (state.tab) {
    case 'main': {
      const distanceM = distanceToday(state.save.walk, now);
      return mainScreen({
        distanceM, odds: spotOdds('station', distanceM), busOdds: spotOdds('bus_stop', distanceM), nextStepM: metersToNextStep(distanceM), shards: state.save.shards,
        geo: state.geo, accuracyM: state.accuracyM, near: ticketSpots(now), nearest: nearestSpot(), storageOk, busPass: busPassToday(state.save, now),
        friend: { count: friendCandidates(state.save).length, doneThisWeek: state.save.friendWeek === weekStart(now) },
        open: folds,
      });
    }
    case 'zukan': {
      const id = state.detailId;
      if (id?.startsWith('common:')) return busDetailScreen(catalog.common.find((c) => c.itemId === id)!, state.save.collection);
      if (id?.startsWith('secret:')) return secretDetailScreen(secretFace(id), state.save.collection[id]?.count ?? 0);
      if (id) return detailScreen(spotById.get(id)!, cards[id], state.save.collection, canShardSpin(state.save, id));
      const secrets = ownedSecrets();
      // 記録を読み込み直して裏カードが無くなったら、「???」の切り替えは消えるので駅に戻す
      if (state.zukanTab === 'secret' && secrets.length === 0) state.zukanTab = 'station';
      return zukanScreen(state.zukanTab, stations, cards, catalog.common, secrets, state.save.collection, progressOf(state.save, stations));
    }
    case 'settings': {
      if (state.showNotes) return notesScreen(ownedSecrets().length > 0, cloudEnabled);
      const cardCount = cardTotal(state.save);
      return settingsScreen(state.save, state.pendingImport, cardCount, VERSION, state.gpsMode, drawPassLines, passLogLines, cloudView(), state.more, usualViews());
    }
    case 'diary':
      return diaryScreen(diaryDays(state.save.diary, now), state.diaryDate, (id) => spotById.get(id), state.save.diaryNotes, state.diaryEditing);
    case 'map':
      return '';
  }
}

let lastHtml = '';
let lastTabs = '';
let lastSheet = '';
function render(): void {
  const now = Date.now();
  // 結果画面だけネイビーの背景で締める
  document.body.classList.toggle('dark', !!state.results);
  // 裏カードが出た結果は、ネイビーの代わりに濃い紫
  document.body.classList.toggle('secret', !!state.results?.some((r) => r.rarity === 'SECRET'));
  const showMap = state.tab === 'map' && !state.results;
  // 同じ中身なら書き換えない(1秒ごとの測位で画面を作り直すと、押している途中のボタンが消えるため)
  const html = showMap ? '' : screenHtml(now);
  if (html !== lastHtml) {
    screenEl.innerHTML = html;
    lastHtml = html;
  }
  syncDistance(screenEl, km(distanceToday(state.save.walk, now)));
  screenEl.hidden = showMap;
  mapScreenEl.hidden = !showMap;
  if (showMap) {
    if (!mapView) {
      mapView = createMapView(document.getElementById('map')!, stations, busStops, cards, busStatus, onMapTap);
      mapView.setRanges(mapRanges);
    }
    mapView.resize();
    mapView.update(state.fix, ownedSpotIds());
    const lines = drawPassLines && passLines.date === localDate(now) ? passLines.lines : [];
    const key = `${lines.length}:${passLines.date}`;
    if (key !== passLinesShown) {
      mapView.setPassLines(lines);
      passLinesShown = key;
    }
    document.getElementById('map-msg')!.textContent = onMapTap
      ? '位置シミュレーター: 地図をタップした場所にいることにします'
      : `大きな丸は駅。オレンジは、カードを持っている駅。黄色の小さな点はバス停。点をタップすると、名前と回せるかどうかが出る。駅やバス停の${CONFIG.enterRadiusM}m以内に入ると、その日のうちは、どこでも回せる。`;
  }
  // 前に描いた文字列と比べる。innerHTML と比べると、ブラウザが書き方を変えて返す(<use/> → <use></use>)ので毎回「違う」になり、
  // 測位のたびに作り直して、押している途中のタブが消えていた
  const tabs = tabbar(state.results ? 'main' : state.tab);
  if (tabs !== lastTabs) {
    tabbarEl.innerHTML = tabs;
    lastTabs = tabs;
  }
  toastEl.innerHTML = state.toast ? `<div class="toast" role="status">${state.toast}</div>` : '';
  const ask = state.passAsk;
  const detail = state.progDetail ? progressOf(state.save, stations).find((q) => q.key === state.progDetail) : undefined;
  const choosing = choiceSheet();
  if (!choosing) state.cloudChoiceStep = null;
  const sheet = choosing ? choosing
    : state.cloudLogin ? cloudLoginSheet(POLICY_URL)
    : state.cloudDelete ? cloudDeleteSheet()
    : state.friendScan ? friendScanSheet()
    : state.friendShow ? friendShowSheet(myQrSvg())
    : state.friendConfirm ? friendConfirmSheet(friendCandidates(state.save).length)
    : detail ? progressSheet(detail)
    : ask ? passRouteSheet(passRouteView(ask))
    : state.chooser ? chooserSheet(spotById.get(state.chooser.spotId)!.name, state.chooser.count)
    : state.shardSpot ? shardSpinSheet(spotById.get(state.shardSpot)!.name, state.save.shards)
    : state.shardInfo ? shardInfoSheet()
    : state.howto ? howtoSheet()
    : state.walkOffer ? walkShardsSheet(state.walkOffer.items, state.walkOffer.shards, localDate(Date.now())) : '';
  // 中身が同じなら描き直さない(測位のたびに作り直すと、押している途中のボタンが消える)
  if (sheet !== lastSheet) {
    const listTop = sheetEl.querySelector('.route-list')?.scrollTop ?? 0;
    sheetEl.innerHTML = sheet;
    const list = sheetEl.querySelector('.route-list');
    if (list) list.scrollTop = listTop;
    lastSheet = sheet;
  }
}

let toastTimer = 0;
function showToast(text: string): void {
  state.toast = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { state.toast = null; render(); }, 4000);
}

// ---------- 操作 ----------
// 端末に保存した古い版ではなく、公開中の最新版で開き直す。記録は端末に保存してあるので消えない
async function reloadLatest(): Promise<void> {
  showToast('最新版を確かめています。');
  render();
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  try {
    await reg?.update();
  } catch {
    // 電波がないときは、保存してある今の版で開き直す
  }
  const next = reg?.installing ?? reg?.waiting;
  if (next) {
    await new Promise<void>((resolve) => {
      const check = () => { if (next.state === 'activated' || next.state === 'redundant') resolve(); };
      next.addEventListener('statechange', check);
      check();
      setTimeout(resolve, 10_000);
    });
  }
  location.reload();
}

/**
 * 1か所ぶんの抽選。駅は、範囲内なら今の距離、範囲の外ならその範囲を出たときの距離で確率を決める。バス停の確率は距離で変わらない。
 * バス停では先に裏カードを引く(確率はその時点のかけらで決まり、移動距離は関係しない)。出なければ共通のカード
 */
function draw(data: SaveData, spotId: string, inside: Set<string>, now: number): Spin {
  const isStation = spotById.get(spotId)!.kind === 'station';
  if (!isStation && (forceSecret || Math.random() < secretChance(data.shards))) return { spotId, rarity: 'SECRET', itemId: catalog.secretAt(spotId) };
  const distanceM = spinDistanceM(data, spotId, inside.has(spotId), distanceToday(data.walk, now), now);
  const rarity = drawRarity(spotOdds(isStation ? 'station' : 'bus_stop', distanceM), Math.random);
  const itemId = isStation ? stationItemId(spotId, rarity) : pickCommon(catalog.common, rarity, Math.random).itemId;
  return { spotId, rarity, itemId };
}

/** いま回せるバス停 */
function readyBusStops(now: number, inside: Set<string>): string[] {
  return ticketSpots(now).filter((n) => n.spot.kind === 'bus_stop' && canSpin(n.spot.id, now, inside)).map((n) => n.spot.id);
}

/** 「回す」を押したとき。バス停で、ほかにも回せるバス停があれば、1か所だけかまとめてかを先に聞く */
function spin(spotId: string): void {
  const now = Date.now();
  const inside = new Set(geofence.insideStopIds());
  if (!canSpin(spotId, now, inside)) return;
  if (spotById.get(spotId)!.kind === 'bus_stop') {
    const count = readyBusStops(now, inside).length;
    if (count >= 2) {
      state.chooser = { spotId, count };
      render();
      return;
    }
  }
  spinSpots([spotId]);
}

/**
 * 回す演出のあとに結果を出す。記録はもう保存してある。裏カードだけなら特別な演出。
 * まとめて回して裏カードが混ざったときは、先にほかのカードを見せ、結果の画面から離れるときに裏カードの演出(revealHeldSecrets)
 */
function showResults(results: NonNullable<typeof state.results>): void {
  const secrets = results.filter((r) => r.rarity === 'SECRET');
  const hold = secrets.length > 0 && secrets.length < results.length;
  const special = secrets.length > 0 && !hold;
  playSpin(() => {
    state.results = hold ? results.filter((r) => r.rarity !== 'SECRET') : results;
    state.secretQueue = hold ? secrets : null;
    state.resultPick = null;
    render();
    window.scrollTo(0, 0);
    if (special) playSecretCard(screenEl);
  }, special);
}

/** 残しておいた裏カードがあれば、特別な演出のあとに裏カードの結果の画面を出す。出したら true */
function revealHeldSecrets(): boolean {
  const secrets = state.secretQueue;
  if (!secrets) return false;
  // 演出の間も裏で画面は描き直されるので、結果を出すまで残している印は消さない
  playSecretBurst(() => {
    state.secretQueue = null;
    state.results = secrets;
    state.resultPick = null;
    render();
    window.scrollTo(0, 0);
    playSecretCard(screenEl);
  });
  return true;
}

function spinSpots(spotIds: string[]): void {
  const now = Date.now();
  const inside = new Set(geofence.insideStopIds());
  const ready = spotIds.filter((id) => canSpin(id, now, inside));
  state.chooser = null;
  if (ready.length === 0) { render(); return; }
  const { data, results } = applySpins(state.save, ready, now, (d, id) => draw(d, id, inside, now));
  state.save = data;
  persist();
  render();
  showResults(results);
}

/** かけらで駅のガチャを回す。確率はホームの表と同じ(今日の移動距離で上がる)。待ち時間・回す権利は変えない */
// ---------- 友達のQR ----------
// QRに入れる駅の並びは、カードの番号順(毎回同じ並びになる)
const stationOrder = Object.keys(cards);

function myQrSvg(): string {
  const qr = qrcode(0, 'M');
  qr.addData(encodeQr(stationOrder, state.save));
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

let scanner: { stop(): void; destroy(): void } | null = null;
let scanDone = false;

function stopFriendScan(): void {
  scanner?.stop();
  scanner?.destroy();
  scanner = null;
}

/** 読めたQRを候補に足して、読み取りを終える。トリップガチャのQRでなければ読み続ける */
function onFriendQr(text: string): void {
  if (scanDone) return;
  const bits = decodeQr(text);
  if (!bits) {
    const msg = document.getElementById('qr-msg');
    if (msg) msg.textContent = 'トリップガチャのQRではありません。';
    return;
  }
  scanDone = true;
  const { data, added, replaced } = setBatch(state.save, friendStations(stationOrder, bits, state.save));
  state.save = data;
  persist();
  stopFriendScan();
  state.friendScan = false;
  render();
  showToast(added > 0 ? `友達の駅が${added}駅、候補に入った。${replaced ? '前の候補は、入れ替わった。' : ''}` : '新しい駅は、ありませんでした。');
}

async function startFriendScan(): Promise<void> {
  const video = document.getElementById('qr-video') as HTMLVideoElement | null;
  const say = (t: string) => { const m = document.getElementById('qr-msg'); if (m) m.textContent = t; };
  if (!video) return;
  scanDone = false;
  try {
    const { default: QrScanner } = await import('qr-scanner');
    if (!state.friendScan) return;
    const s = new QrScanner(video, (r) => onFriendQr(r.data), { preferredCamera: 'environment', maxScansPerSecond: 8, returnDetailedScanResult: true, highlightScanRegion: true });
    scanner = s;
    await s.start();
    if (!state.friendScan) stopFriendScan();
  } catch {
    video.parentElement?.style.setProperty('display', 'none');
    say('カメラが使えません。ブラウザやiPhoneの設定で、このアプリのカメラを許可してから、もう一度開いてください。');
  }
}

/** 友達の駅を、候補からランダムに1駅回す。確率は駅ガチャと同じ(今日の移動距離)。待ち時間・回す権利・日記は変えない */
function friendSpin(): void {
  state.friendConfirm = false;
  const now = Date.now();
  const distanceM = distanceToday(state.save.walk, now);
  const r = applyFriendSpin(state.save, now, () => drawRarity(spotOdds('station', distanceM), Math.random));
  if (!r) { render(); return; }
  state.save = r.data;
  persist();
  render();
  showResults([r.result]);
}

function shardSpin(spotId: string): void {
  const now = Date.now();
  state.shardSpot = null;
  const rarity = drawRarity(spotOdds('station', distanceToday(state.save.walk, now)), Math.random);
  const r = applyShardSpin(state.save, spotId, rarity, now);
  if (!r) { render(); return; }
  state.save = r.data;
  persist();
  render();
  showResults([{ ...r.result, spotId }]);
}

/** 通過したバス停の回数で1回回す。どのバス停かは決まっていないので、共通のカードだけ(裏カードは出ない) */
function spinBusPass(): void {
  const now = Date.now();
  const rarity = drawRarity(spotOdds('bus_stop', distanceToday(state.save.walk, now)), Math.random);
  const r = applyBusPassSpin(state.save, rarity, pickCommon(catalog.common, rarity, Math.random).itemId, now);
  if (!r) { render(); return; }
  state.save = r.data;
  persist();
  render();
  showResults([{ ...r.result, spotId: 'bus-pass' }]);
}

function downloadFile(file: File): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function exportSave(): Promise<void> {
  const name = `trip-gacha-${localDate(Date.now())}.json`;
  try {
    await exportOnWeb(name, exportJson(state.save), navigator, downloadFile);
  } catch (e) {
    if (isShareCanceled(e)) return;
    showToast('書き出せませんでした。もう一度試してください。');
    render();
  }
}

app.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el) return;
  switch (el.dataset.act) {
    case 'tab':
      if (revealHeldSecrets()) return;
      state.tab = el.dataset.tab as Tab;
      state.diaryDate = null;
      state.diaryEditing = false;
      state.results = null;
      state.chooser = null;
      state.shardSpot = null;
      state.shardInfo = false;
      state.detailId = null;
      state.showNotes = false;
      window.scrollTo(0, 0);
      break;
    case 'notes': state.showNotes = true; window.scrollTo(0, 0); break;
    case 'close-notes': state.showNotes = false; window.scrollTo(0, 0); break;
    case 'spin': spin(el.dataset.spot!); return;
    case 'spin-pass': spinBusPass(); return;
    case 'pass-mode': if (state.passAsk && state.passAsk.sel >= 0) answerPassMode(state.passAsk.sel); return;
    case 'pass-chip': togglePassChip(el.dataset.m as PassMode); return;
    case 'pass-pick': if (state.passAsk) { state.passAsk.sel = Number(el.dataset.i); state.passAsk.touched = true; render(); } return;
    case 'pass-mode-unknown': answerPassMode(null); return;
    case 'toggle-pass-lines':
      drawPassLines = !drawPassLines;
      writeLocal(PASS_DRAW_KEY, drawPassLines);
      break;
    case 'spin-one': if (state.chooser) spinSpots([state.chooser.spotId]); return;
    case 'spin-all': spinSpots(readyBusStops(Date.now(), new Set(geofence.insideStopIds()))); return;
    case 'chooser-cancel': state.chooser = null; break;
    case 'shard-spin': state.shardSpot = el.dataset.spot!; break;
    case 'shard-spin-go': if (state.shardSpot) shardSpin(state.shardSpot); return;
    case 'shard-cancel': state.shardSpot = null; break;
    case 'shard-info': state.shardInfo = true; break;
    case 'shard-info-close': state.shardInfo = false; break;
    case 'howto': state.howto = true; break;
    case 'more': state.more = !state.more; break;
    case 'howto-close': state.howto = false; writeLocal(HOWTO_KEY, true); break;
    case 'walk-shards-claim': {
      const offer = state.walkOffer;
      state.walkOffer = null;
      if (offer) {
        state.save = claimWalkShards(state.save, Date.now(), offer.items).data;
        persist();
      }
      break;
    }
    case 'fold': {
      const key = el.dataset.fold as keyof Folds;
      folds[key] = !folds[key];
      writeLocal(FOLDS_KEY, folds);
      break;
    }
    case 'friend-show': state.friendShow = true; break;
    case 'friend-close': state.friendShow = false; break;
    case 'friend-scan': state.friendScan = true; render(); startFriendScan(); return;
    case 'friend-scan-close': stopFriendScan(); state.friendScan = false; break;
    case 'friend-spin': state.friendConfirm = true; break;
    case 'friend-cancel': state.friendConfirm = false; break;
    case 'friend-spin-go': friendSpin(); return;
    case 'prog-detail': state.progDetail = el.dataset.key ?? null; break;
    case 'prog-close': state.progDetail = null; break;
    case 'result-zukan': {
      // 1枚ならそのカードを開く。まとめて回したとき(バス停だけ)は、バス停の図鑑の一覧へ
      const rs = state.results ?? [];
      const r = rs.length === 1 ? rs[0] : null;
      const isStation = !!r?.itemId.startsWith('station:');
      state.zukanTab = isStation ? 'station' : r?.rarity === 'SECRET' ? 'secret' : 'bus';
      state.detailId = r ? (isStation ? r.spotId : r.itemId) : null;
      zukanScrollY = null;
      state.results = null;
      state.tab = 'zukan';
      window.scrollTo(0, 0);
      break;
    }
    case 'result-back': if (revealHeldSecrets()) return; state.results = null; state.tab = 'main'; state.detailId = null; window.scrollTo(0, 0); break;
    case 'result-pick': state.resultPick = Number(el.dataset.i); break;
    case 'detail':
      zukanScrollY = window.scrollY;
      state.detailId = el.dataset.spot ?? el.dataset.item!;
      window.scrollTo(0, 0);
      break;
    case 'close-detail': {
      const id = state.detailId;
      state.detailId = null;
      render();
      // 一覧から開いたなら元の位置へ。結果画面から開いたなら、そのカードが見える位置へ
      if (zukanScrollY != null) window.scrollTo(0, zukanScrollY);
      else document.querySelector(`[data-spot="${id}"], [data-item="${id}"]`)?.scrollIntoView({ block: 'center' });
      zukanScrollY = null;
      return;
    }
    case 'diary-day': state.diaryDate = el.dataset.date ?? null; state.diaryEditing = false; window.scrollTo(0, 0); break;
    case 'diary-back': state.diaryDate = null; state.diaryEditing = false; window.scrollTo(0, 0); break;
    case 'diary-note-edit': state.diaryEditing = true; break;
    case 'diary-note-cancel': state.diaryEditing = false; break;
    case 'diary-note-save': {
      const text = document.getElementById('diary-note') instanceof HTMLTextAreaElement ? (document.getElementById('diary-note') as HTMLTextAreaElement).value : null;
      const date = el.dataset.date;
      if (text !== null && date) {
        state.save = { ...state.save, diaryNotes: setNote(state.save.diaryNotes, date, text, Date.now()) };
        persist();
      }
      state.diaryEditing = false;
      break;
    }
    case 'zukan-tab': state.zukanTab = el.dataset.z as ZukanTab; break;
    case 'usual-forget': state.save = { ...state.save, usualRoutes: forget(state.save.usualRoutes, el.dataset.key ?? '') }; persist(); break;
    case 'usual-clear': state.save = { ...state.save, usualRoutes: {} }; persist(); showToast('いつもの道を消しました。'); break;
    case 'export': exportSave(); return;
    case 'import-apply':
      if (state.pendingImport) {
        // 今日の移動距離とかけらの配った記録は、この端末のまま(古いファイルで同じ分を何度ももらえないように)
        state.save = { ...state.pendingImport.data, walk: state.save.walk, walkShards: state.save.walkShards, usualRoutes: state.save.usualRoutes, lastFix: state.save.lastFix, pending: state.save.pending };
        persist(true);
        showToast('記録を読み込みました。');
      }
      state.pendingImport = null;
      break;
    case 'import-cancel': state.pendingImport = null; break;
    case 'cloud-login-ask': state.cloudLogin = true; break;
    case 'cloud-login-cancel': state.cloudLogin = false; break;
    case 'cloud-login-go': cloudLoginGo(); return;
    case 'cloud-logout': void cloud?.signOut().catch(() => showToast('ログアウトできませんでした。')); return;
    case 'cloud-delete-ask': state.cloudDelete = true; break;
    case 'cloud-delete-cancel': state.cloudDelete = false; break;
    case 'cloud-delete-go': cloudDeleteGo(); return;
    case 'cloud-choose': state.cloudChoiceStep = el.dataset.which as 'server' | 'device' | 'fresh'; break;
    case 'cloud-save-device':
      void cloud?.choose('device').then(() => {
        if (cloud?.view().state === 'error') showToast('できませんでした。通信を確かめて、もう一度試してください。');
        render();
      });
      return;
    case 'cloud-choose-back': state.cloudChoiceStep = null; break;
    case 'cloud-choose-cancel': void cloud?.signOut().catch(() => showToast('ログアウトできませんでした。')); return;
    case 'cloud-choose-go': {
      const which = state.cloudChoiceStep;
      if (!which || !cloud) return;
      void cloud.choose(which).then(() => {
        if (cloud?.view().state === 'error') showToast('できませんでした。通信を確かめて、もう一度試してください。');
        render();
      });
      return;
    }
    case 'map-center': refreshAndCenter(); return;
    case 'map-help': {
      // 地図の見方は、押したときだけ出す(地図を広く見せるため)
      const msg = document.getElementById('map-msg')!;
      msg.hidden = !msg.hidden;
      el.setAttribute('aria-expanded', String(!msg.hidden));
      return;
    }
    case 'map-range': toggleRange(el.dataset.kind as keyof MapRanges); return;
    case 'reload': (el as HTMLButtonElement).disabled = true; reloadLatest(); return;
    default: return;
  }
  render();
});

app.addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  if (input.dataset.act !== 'import-file' || !input.files?.[0]) return;
  const file = input.files[0];
  try {
    state.pendingImport = { data: parseSave(await file.text()), fileName: file.name };
  } catch (err) {
    state.pendingImport = null;
    showToast(`読み込めませんでした: ${(err as Error).message}。今の記録はそのままです。`);
  }
  input.value = '';
  render();
});

/** ログインの小窓は、押した直後に開かないとブラウザに止められる。ここでは待たずに呼ぶ */
function cloudLoginGo(): void {
  if (!cloud) return;
  const done = cloud.signIn();
  state.cloudLogin = false;
  render();
  done.catch((e) => {
    const code = (e as { code?: string }).code;
    // 小窓を閉じただけなら、何も知らせない
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
    showToast(code === 'auth/popup-blocked' ? 'ログインの小窓を開けませんでした。ポップアップを許可してください。' : 'ログインできませんでした。もう一度試してください。');
    render();
  });
}

function cloudDeleteGo(): void {
  if (!cloud) return;
  const done = cloud.deleteAll();
  state.cloudDelete = false;
  render();
  done.then(
    () => { showToast('サーバーの記録を消しました。この端末の記録は残っています。'); render(); },
    (e) => {
      const code = (e as { code?: string }).code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') { showToast('消すのをやめました。'); render(); return; }
      showToast('消せませんでした。もう一度試してください。');
      render();
    },
  );
}

if (cloudEnabled && !allCards) {
  openFirebase().then((api) => {
    cloud = createCloudSync({
      api,
      getSave: () => state.save,
      applySave: (s) => { state.save = s; persist(); showToast(isPristine(s) ? '新しく始めました。' : 'サーバーの記録と合わせました。'); render(); },
      getSavedAt: () => { try { return Number(localStorage.getItem(SAVED_AT_KEY)) || 0; } catch { return 0; } },
      setSavedAt: (t) => { try { localStorage.setItem(SAVED_AT_KEY, String(t)); } catch { /* 覚えられなくても遊びは続ける */ } },
      getAsk: () => { try { return localStorage.getItem(CLOUD_ASK_KEY) === '1'; } catch { return false; } },
      setAsk: (on) => { try { if (on) localStorage.setItem(CLOUD_ASK_KEY, '1'); else localStorage.removeItem(CLOUD_ASK_KEY); } catch { /* 覚えられなくても遊びは続ける */ } },
      now: Date.now,
      timer: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
      onChange: render,
      debounceMs: CONFIG.cloudDebounceMs, minIntervalMs: CONFIG.cloudMinIntervalMs, refreshMs: CONFIG.cloudRefreshMs,
    });
    cloud.start();
    render();
  }).catch(() => {
    // 読み込めなければ、ログインの欄を出さずに今までどおり遊べる
  });
  // 画面を閉じる・離れるときは今すぐ、戻ったときと通信が戻ったときは間が空いていれば取り直す
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') cloud?.flush();
    else cloud?.refresh();
  });
  window.addEventListener('online', () => cloud?.refresh());
}

// ---------- 現在地 ----------
let locationSource: LocationSource | null = null;
// 地図の「現在地へ」を押した後、次に届いた位置へ地図を動かす
let centerOnNextFix = false;

function refreshAndCenter(): void {
  if (state.geo === 'denied') {
    showToast('位置情報がオフです。');
  } else {
    showToast('現在地を取り直しています。');
    centerOnNextFix = true;
    locationSource?.refresh();
  }
  render();
}

// ---------- 閉じている間の通過 ----------
// 道のデータ(約2.5MB)は、推測が要るときに初めて読む。端末には最初から保存してあるので電波がなくても読める
let network: Promise<Network> | null = null;
function loadNetwork(): Promise<Network> {
  network ??= Promise.all(['roads', 'transit'].map((n) => fetch(`route/${n}.json`).then((r) => {
    if (!r.ok) throw new Error(r.statusText);
    return r.json();
  }))).then(([roads, transit]) => buildNetwork(roads, transit, spots));
  network.catch(() => { network = null; });
  return network;
}

/** 区間を1つ片付ける(先頭の区間)。道すじが出たら通過、出なければバス停の回数。何も付かないこともある */
function resolveSegment(seg: PassSegment, r: Inference, usual = false): void {
  let data: SaveData = { ...state.save, pending: state.save.pending.slice(1) };
  let message = '';
  if (r.kind === 'route') {
    const before = data.passedAt;
    data = applyPassRoute(data, seg, r.candidate.lengthM, r.candidate.passes);
    const added = Object.keys(data.passedAt).filter((id) => data.passedAt[id] !== before[id]).length;
    if (added > 0) message = usual ? `いつもの道で、${added}か所を通過。違うときは設定の「いつもの道」で消せる。` : `閉じている間に、${added}か所を通過。`;
    const today = localDate(seg.to.t);
    passLines = { date: today, lines: [...(passLines.date === today ? passLines.lines : []), r.candidate.line] };
    writeLocal(PASS_LINES_KEY, passLines);
  } else if (r.kind === 'count') {
    data = applyPassCount(data, seg.to.t, r.count);
    message = `閉じている間に、バス停を${r.count}回ぶん通過。`;
  }
  state.save = data;
  persist();
  if (message) showToast(message);
}

// 通った道を選ぶ画面
const PASS_CHIPS: PassMode[] = ['train', 'bus', 'bike', 'car', 'walk'];
let baseRoads: BaseRoads | null = null;

function passElapsed(ask: NonNullable<typeof state.passAsk>): number {
  return ask.seg.to.t - ask.seg.from.t;
}

function passRouteView(ask: NonNullable<typeof state.passAsk>) {
  const list = listPatterns(ask.options, ask.on, passElapsed(ask));
  const sel = list.find((p) => p === ask.options[ask.sel]) ?? null;
  return {
    minutes: Math.round(passElapsed(ask) / 60000),
    chips: PASS_CHIPS.map((mode) => ({ mode, label: PASS_MODE_LABEL[mode], on: ask.on.has(mode), disabled: !ask.options.some((p) => p.modes.includes(mode)) })),
    rows: list.map((p) => ({ i: ask.options.indexOf(p), title: p.title, sub: p.sub, min: Math.round(p.typicalMs / 60000), count: p.passes.length, sel: p === sel })),
    mapSvg: routeMapSvg(list, sel, ask.seg.from, ask.seg.to, baseRoads),
  };
}

function togglePassChip(mode: PassMode): void {
  const ask = state.passAsk;
  if (!ask) return;
  ask.touched = true;
  if (!ask.on.delete(mode)) ask.on.add(mode);
  const list = listPatterns(ask.options, ask.on, passElapsed(ask));
  if (!list.includes(ask.options[ask.sel])) ask.sel = list.length ? ask.options.indexOf(list[0]) : -1;
  render();
}

/** 通った道を聞く。最初は、いちばんありそうな道の乗り物と道を選んである */
function askPassRoute(seg: PassSegment, options: Pattern[]): void {
  const on = new Set(options[0].modes);
  const first = listPatterns(options, on, seg.to.t - seg.from.t)[0];
  state.passAsk = { seg, options, on, sel: first ? options.indexOf(first) : 0, touched: false };
  void loadBaseRoads().then((roads) => { baseRoads = roads; render(); });
}

/** 出発・到着それぞれの近くの駅・バス停の組。どちらかが近くに無ければ null(覚えない・使わない) */
function usualKey(seg: PassSegment): string | null {
  const a = nearSpotId(spots, seg.from), b = nearSpotId(spots, seg.to);
  return a && b ? routeKey(a, b) : null;
}

/** いつもの道(続けて同じ経路を選んだ回数が足りている)で、今回の候補にも同じ経路があれば、それ */
function usualAnswer(seg: PassSegment, options: Pattern[]): { key: string; pattern: Pattern } | null {
  const key = usualKey(seg);
  const usual = key ? usualFor(state.save.usualRoutes, key) : null;
  // 自動で決めた回数が続いたら、間違いが固まったままにならないよう1回聞き直す
  if (!key || !usual || needsRecheck(usual)) return null;
  // 同じ名前の経路が2つ以上あるとき(同名のバス路線など)は、どちらか分からないので自動で決めない
  const same = options.filter((p) => signature(p) === usual.sig);
  return same.length === 1 ? { key, pattern: same[0] } : null;
}

function usualViews(): UsualView[] {
  const name = (id: string) => spots.find((s) => s.id === id)?.name ?? id;
  return Object.entries(state.save.usualRoutes).filter(([, r]) => r.count >= CONFIG.usualMinCount).map(([key, r]) => {
    const [a, b] = key.split('>');
    return { key, label: `${name(a)}の近く → ${name(b)}の近く`, sub: `${r.sig.split('|')[0]}(${Math.floor(r.count)}回続けて選んだ)` };
  });
}

/** 通った道を聞いたときの答え。null は「わからない」(どのバス停かは決めずに回数だけ) */
function answerPassMode(i: number | null): void {
  const ask = state.passAsk;
  if (!ask) return;
  state.passAsk = null;
  const c = i == null || i < 0 ? null : ask.options[i];
  const count = passCount(ask.seg.from, ask.seg.to);
  // 選んだ経路を覚える(出発・到着の最寄りの駅・バス停の id と経路の名前だけ。座標は残さない)
  const key = c ? usualKey(ask.seg) : null;
  // 同じ名前の経路が候補に2つ以上あれば、どちらを選んだか分からないので覚えない
  if (c && key && ask.options.filter((p) => signature(p) === signature(c)).length === 1) state.save = { ...state.save, usualRoutes: learn(state.save.usualRoutes, key, signature(c), Date.now(), ask.touched) };
  resolveSegment(ask.seg, c ? { kind: 'route', candidate: c } : count > 0 ? { kind: 'count', count } : { kind: 'none' });
  render();
  processPending();
}

let processing = false;
/** たまっている区間を順に推測する。乗り物を聞く区間があれば、答えが来るまで止まる。日付が変わった区間は捨てる */
async function processPending(): Promise<void> {
  if (processing || state.passAsk) return;
  const today = localDate(Date.now());
  if (state.save.pending.some((s) => localDate(s.to.t) !== today)) {
    state.save = { ...state.save, pending: state.save.pending.filter((s) => localDate(s.to.t) === today) };
    persist();
  }
  if (state.save.pending.length === 0) return;
  processing = true;
  try {
    const net = await loadNetwork();
    while (state.save.pending.length > 0 && !state.passAsk) {
      const seg = state.save.pending[0];
      const r = inferSegment(net, seg.from, seg.to);
      passLog(`推測の結果: ${r.kind === 'route' ? `${PASS_MODE_LABEL[r.candidate.mode]}・${r.candidate.passes.length}か所` : r.kind === 'ask' ? `通った道を聞く(候補${r.options.length}つ)` : r.kind === 'count' ? `バス停の回数 ${r.count}回` : '何も付けない'}`);
      const usual = r.kind === 'ask' ? usualAnswer(seg, r.options) : null;
      if (usual) {
        state.save = { ...state.save, usualRoutes: usedAuto(state.save.usualRoutes, usual.key, Date.now()) };
        resolveSegment(seg, { kind: 'route', candidate: usual.pattern }, true);
      }
      else if (r.kind === 'ask') askPassRoute(seg, r.options);
      else resolveSegment(seg, r);
    }
  } catch (e) {
    // 道のデータが読めない(まだ端末に保存できていない)。区間は残し、次に位置が来たときにもう一度
    passLog(`推測できなかった: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    processing = false;
    render();
  }
}

/** 開いたときに、まだ配っていない分があれば知らせる(開いたまま超えた分は、次に開いたときに出る) */
function offerWalkShards(): void {
  if (allCards || state.walkOffer) return;
  const due = dueWalkShards(state.save, Date.now());
  if (due.shards <= 0) return;
  state.walkOffer = due;
  render();
}

function onFix(fix: Fix): void {
  // 日付が変わって距離が0に戻る前に、前の日の分を取っておく
  state.save = settleWalkShards(state.save, fix.t);
  state.fix = fix;
  state.accuracyM = fix.accuracyM;
  const accepted = geofence.update(fix).accepted;
  state.geo = accepted ? 'ok' : 'waiting-accuracy';
  const prevWalk = state.save.walk;
  const walk = addFix(prevWalk, fix);
  // 範囲内にいた記録が、回す権利になる(この後は範囲の外でも回せる)。そのときの移動距離で、外で回すときの確率を決める
  const visited = accepted ? markVisited(state.save, geofence.insideStopIds(), fix.t, distanceToday(walk, fix.t)) : state.save;
  let next: SaveData = { ...visited, walk };
  const last = state.save.lastFix;
  // 閉じる前に測った古い位置は、区間の端にしない(使うと、閉じていた時間が消えて推測されなくなる)
  const fresh = Date.now() - fix.t <= CONFIG.passFreshMs && (!last || fix.t > last.t);
  if (logFixes > 0) {
    logFixes--;
    const since = last ? `前回の位置から${Math.round((fix.t - last.t) / 60000)}分・${Math.round(haversineDistanceM(last.lat, last.lon, fix.lat, fix.lon))}m` : '前回の位置なし';
    passLog(`位置 精度${Math.round(fix.accuracyM ?? 0)}m・${Math.round((Date.now() - fix.t) / 1000)}秒前に測った・${since}${accepted ? '' : '・精度待ち'}${fresh ? '' : '・古いので使わない'}`);
  }
  if (accepted && fresh) {
    // 前の位置から時間がたち、離れた所で開き直したら、その間の道すじを推測する区間をためる。
    // 移動距離にはこの位置を受け取ったときにまっすぐの距離が足されているので、推測した道のりからはその分を引いて足す
    if (isPassSegment(last, fix)) {
      const addedM = walk.distanceDate === prevWalk.distanceDate ? Math.max(0, walk.dailyDistanceM - prevWalk.dailyDistanceM) : 0;
      next = { ...next, pending: [...next.pending, { from: last!, to: { lat: fix.lat, lon: fix.lon, t: fix.t }, addedM }] };
      passLog('区間をためた(推測する)');
      logFixes = 0;
    }
    next = { ...next, lastFix: { lat: fix.lat, lon: fix.lon, t: fix.t, distanceM: distanceToday(walk, fix.t) } };
  }
  state.save = next;
  persist();
  processPending();
  render();
  if (centerOnNextFix) {
    centerOnNextFix = false;
    mapView?.center();
  }
}

function onLocationError(kind: 'denied' | 'unavailable'): void {
  centerOnNextFix = false;
  // 一度でも測れていれば、一時的な失敗(電波など)は表示を変えない
  if (kind === 'denied' || !state.fix) state.geo = kind;
  // 許可がないと位置を取りに行くのをやめるので、取り方の表示も消す
  if (kind === 'denied') state.gpsMode = null;
  render();
}

async function startLocation(): Promise<void> {
  let source: LocationSource = browserLocation;
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('sim')) {
    const { createSimLocation } = await import('./dev/sim.ts');
    const hachioji = stations.find((s) => s.name === '八王子')!;
    const sim = createSimLocation({ lat: hachioji.lat, lon: hachioji.lon });
    source = sim.source;
    state.gpsMode = 'sim';
    onMapTap = (lat, lon) => sim.moveTo(lat, lon);
    document.body.insertAdjacentHTML('beforeend', '<div class="sim-badge">位置シミュレーター</div>');
  }
  locationSource = source;
  source.start(onFix, onLocationError, (mode) => { state.gpsMode = mode; render(); });
}

// 起動の演出の間、距離は 0.0 で止めておき、終わったら今日の距離まで回す
persist();
holdDistance('0.0');
render();
startLocation();
playIntro().then(() => {
  releaseDistance();
  render();
  offerWalkShards();
});
// 待ち時間の残りと、日付の変わり目を表示に反映する
setInterval(render, 15_000);
