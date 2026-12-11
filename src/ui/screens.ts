import { CONFIG, RARITIES, RARITY_LABEL } from '../config.ts';
import type { Odds } from '../gacha.ts';
import { stationItemId } from '../gacha.ts';
import { NEIGHBOR_CITIES, type CardRarity, type CommonCard, type Rarity, type Spot, type StationCard } from '../items.ts';
import type { GpsMode } from '../location.ts';
import { BUS_PASS_SPOT, DIARY_NOTE_MAX, type DiaryDay, type DiaryNotes } from '../diary.ts';
import { LINES, cityOf, type Progress } from '../progress.ts';
import type { SaveData } from '../store.ts';
import type { DayKm } from '../walk-shards.ts';
import { cardHtml, placeholderHtml, type CardFace } from './card.ts';
import { distanceLabel, esc, km } from './html.ts';
import { icon } from './icons.ts';
import { digitsHtml } from './roll.ts';

export type Tab = 'main' | 'zukan' | 'map' | 'diary' | 'settings';
export type GeoStatus = 'starting' | 'denied' | 'unavailable' | 'waiting-accuracy' | 'ok';

const pct = (bp: number) => (bp / 100).toFixed(0);
const MAX_M = (CONFIG.bonusMaxBp / CONFIG.bonusPerStepBp) * CONFIG.bonusStepM;
const STEPS = MAX_M / CONFIG.bonusStepM;

export function tabbar(tab: Tab): string {
  const tabs: [Tab, string, string, string][] = [
    ['main', 'ホーム', 'home', 'o'], ['zukan', '図鑑', 'book', 'm'], ['map', '地図', 'pin', 't'], ['diary', '日記', 'note', 'o'], ['settings', '設定', 'gear', 'n'],
  ];
  return tabs.map(([t, label, ic, color]) =>
    `<button class="tab ${t === tab ? 'on' : ''}" data-act="tab" data-tab="${t}" aria-current="${t === tab ? 'page' : 'false'}"><span class="ic ${color}">${icon(ic)}</span>${label}</button>`).join('');
}

/**
 * 回す権利がある駅・バス停。badge は駅ならカードの番号、バス停なら「バス」。distanceM は現在地が分からなければ null。
 * passed は、今の権利が閉じている間の通過(推測)で付いたもの
 */
export interface NearSpot { spot: Spot; badge: string; distanceM: number | null; remainingMs: number; passed: boolean }

export interface MainView {
  distanceM: number;
  odds: Odds;
  busOdds: Odds;
  nextStepM: number | null;
  shards: number;
  geo: GeoStatus;
  accuracyM: number | null;
  near: NearSpot[];
  nearest: { spot: Spot; distanceM: number } | null;
  storageOk: boolean;
  /** 道すじが出なかった区間で付いた、どのバス停かは決まっていない回す回数 */
  busPass: number;
  /** 友達の駅。count は候補の数、doneThisWeek は今週もう回したか */
  friend: { count: number; doneThisWeek: boolean };
  /** 確率の表と友達の駅を開いているか */
  open: Folds;
}

export interface Folds { odds: boolean; friend: boolean }

function geoNotice(v: MainView): string {
  switch (v.geo) {
    case 'starting':
      return `<div class="notice panel"><b>現在地を、さがしています。</b>位置情報の確認が出たら「許可」を選んでください。</div>`;
    case 'denied':
      return `<div class="notice panel warn"><b>位置情報が、オフ。</b>駅やバス停の近くにいるかを調べるのに使います。ブラウザの設定で、このページに位置情報の利用を許可してから開き直してください。iPhone では「設定」アプリの「プライバシーとセキュリティ」→「位置情報サービス」で、Safari の位置情報がオンになっているかも確かめてください。</div>`;
    case 'unavailable':
      return `<div class="notice panel warn"><b>現在地が、取れない。</b>空の見える場所で少し待つか、アプリを開き直してください。</div>`;
    case 'waiting-accuracy':
      return `<div class="notice panel"><b>位置の精度を、待っています。</b>今の誤差は約${Math.round(v.accuracyM ?? 0)}m。${CONFIG.accuracyLimitM}m以内になるまで、駅・バス停の判定に使いません。</div>`;
    case 'ok':
      return '';
  }
}

export function mainScreen(v: MainView): string {
  const done = Math.floor(Math.min(v.distanceM, MAX_M) / CONFIG.bonusStepM);
  const feet = Array.from({ length: STEPS }, (_, i) => `<svg class="${i < done ? 'on' : 'off'}" viewBox="0 0 21 30" aria-hidden="true"><use href="#i-foot"/></svg>`).join('');
  const caption = v.nextStepM == null
    ? '<span class="mark">運は、もう最大。</span>'
    : `あと<span class="mark o">${Math.ceil(v.nextStepM)}m</span>で、運がひとつ上がる。`;
  // 1か所を1行に。回せる場所を上に、待ち時間中の場所は下に薄くまとめる
  const row = (n: NearSpot) => {
    const ready = n.remainingMs <= 0;
    const right = ready
      ? `<button class="spin-btn" data-act="spin" data-spot="${esc(n.spot.id)}">${icon('capsule')}回す</button>`
      : `<span class="wait-t">あと${Math.ceil(n.remainingMs / 60000)}分</span>`;
    return `<div class="spot ${ready ? '' : 'waiting'}"><span class="no${n.spot.kind === 'bus_stop' ? ' bus' : ''}">${esc(n.badge)}</span><span class="name">${esc(n.spot.name)}${n.passed ? '<span class="pass-tag">通過</span>' : ''}</span><span class="d">${n.distanceM == null ? '' : distanceLabel(n.distanceM)}</span>${right}</div>`;
  };
  // どのバス停かは決まっていない回数は、バス停の一覧の先頭に1行
  const passRow = v.busPass > 0
    ? `<div class="spot"><span class="no bus">バス</span><span class="name">通過したバス停 ×${v.busPass}</span><button class="spin-btn" data-act="spin-pass">${icon('capsule')}回す</button></div>`
    : '';
  // 駅とバス停は出るカードが違うので、見出しを分けて並べる(駅が上)
  const group = (kind: string, title: string) => {
    const spots = v.near.filter((n) => n.spot.kind === kind);
    const extra = kind === 'bus_stop' ? passRow : '';
    if (spots.length === 0 && !extra) return '';
    const ready = spots.filter((n) => n.remainingMs <= 0);
    const waiting = spots.filter((n) => n.remainingMs > 0);
    return `<div class="sub-sec ${kind === 'bus_stop' ? 'bus' : ''}">${title}</div>
      ${ready.length > 0 || extra ? `<div class="spots panel">${extra}${ready.map(row).join('')}</div>` : ''}
      ${waiting.length > 0 ? `<div class="spots wait-list">${waiting.map(row).join('')}</div>` : ''}`;
  };
  // 今日もらった権利は、位置が取れていなくても使える
  const list = v.near.length > 0 || v.busPass > 0
    ? `<div class="sec"><span>回せる場所</span>${icon('gachapon', 'deco')}</div>
      ${group('station', '駅')}${group('bus_stop', 'バス停')}
      ${v.near.some((n) => n.remainingMs > 0) ? '<p class="wait-say">少し、寄り道を。</p>' : ''}`
    : '';
  const empty = v.geo === 'ok' && v.near.length === 0 && v.busPass === 0
    ? `<p class="say">近くに駅・バス停なし。${v.nearest ? `${esc(v.nearest.spot.name)}まで、あと${distanceLabel(v.nearest.distanceM)}。` : ''}</p>`
    : '';
  // 確率は小さな表1つ。横が珍しさ、縦が駅・バス停。スーパーレアの列だけ色を付ける
  const cell = (odds: Odds, r: Rarity) => `<b class="${r === 'SUPER_RARE' ? 'sr' : ''}">${pct(odds[r])}<small>%</small></b>`;
  const oddsTable = `<div class="odds-t panel" role="table" aria-label="今の確率">
    <span></span>${RARITIES.map((r) => `<span class="oh ${r === 'SUPER_RARE' ? 'sr' : ''}"><i class="dot ${r}"></i>${RARITY_LABEL[r]}</span>`).join('')}
    <span class="ok">駅</span>${RARITIES.map((r) => cell(v.odds, r)).join('')}
    <span class="ok">バス停</span>${RARITIES.map((r) => cell(v.busOdds, r)).join('')}
  </div>`;
  // 押すと開いたり閉じたりする見出し
  const fold = (key: keyof Folds, title: string, extra = '') =>
    `<button class="sec fold" data-act="fold" data-fold="${key}" aria-expanded="${v.open[key]}"><span>${title}<i aria-hidden="true">${v.open[key] ? '▲' : '▼'}</i></span>${extra}</button>`;
  const odds = fold('odds', '今の確率') + (v.open.odds ? `<p class="odds-say">歩くほど、駅でスーパーレアが出やすくなる。</p>${oddsTable}` : '');
  const f = v.friend;
  const friend = fold('friend', '友達の駅', icon('gachapon', 'deco')) + (!v.open.friend ? '' : `
    <div class="panel friend">
      <p class="friend-say">友達のQRを読むと、その友達が回した駅が候補になる。回せるのは、その候補からランダムに1駅だけ。週に1回。</p>
      ${f.count > 0 ? `<p class="friend-n">いまの候補 <b>${f.count}</b>駅</p>
      <button class="btn mustard" data-act="friend-spin" ${f.doneThisWeek ? 'disabled' : ''}>${icon('capsule')}友達の駅を1駅回す</button>
      ${f.doneThisWeek ? '<p class="friend-note">今週は回した。次は月曜から。</p>' : ''}` : ''}
      <div class="pair"><button class="btn paper" data-act="friend-show">自分のQRを出す</button><button class="btn paper" data-act="friend-scan">友達のQRを読む</button></div>
    </div>`);
  return `
    ${v.storageOk ? '' : '<div class="notice panel warn"><b>記録が、残せません。</b>このブラウザでは端末に記録を保存できないため、閉じると集めたカードが消えます。プライベートブラウズなら、通常のモードで開いてください。</div>'}
    <div class="top"><span class="logo">トリップガチャ</span><span class="top-r"><button class="shard" data-act="shard-info" aria-label="かけら ${v.shards}。使い道を見る"><span class="ic">${icon('shard')}</span>かけら ${v.shards}<span class="q" aria-hidden="true">?</span></button></span></div>
    <div class="lead">今日、歩いた。</div>
    <div class="huge" role="img" aria-label="${km(v.distanceM)}km"><span class="huge-n">${digitsHtml(km(v.distanceM))}</span><small>km</small></div>
    <div class="feet" role="img" aria-label="${km(MAX_M)}kmまでのうち${km(v.distanceM)}km">${feet}</div>
    <div class="feet-cap">${caption}</div>
    ${odds}
    ${geoNotice(v)}
    ${list}${empty}
    ${friend}`;
}

/**
 * 結果の画面の下のボタン。hold は、まとめて回して裏カードを残しているとき。
 * 図鑑を開くと裏カードが先に見えてしまうので「図鑑で見る」を出さず、「ホームに戻る」を目立たせる(押すと裏カードの演出)
 */
const resultActs = (hold: boolean) => `<div class="acts">
      ${hold ? '' : `<button class="btn mustard" data-act="result-zukan">${icon('book')}図鑑で見る</button>`}
      <button class="btn ${hold ? 'mustard' : 'cream'}" data-act="result-back">ホームに戻る</button>
    </div>`;

/** 結果のスタンプの文字。裏カードは「???」(裏カードとは名乗らない) */
const stampLabel = (rarity: CardRarity) => rarity === 'SECRET' ? '???' : RARITY_LABEL[rarity].replace('スーパー', 'スーパー<br>');

export function resultScreen(card: CardFace, rarity: CardRarity, tint: boolean, isNew: boolean, shardsGained: number, totalShards: number, hold = false): string {
  // 裏カードのかぶりは、かけらが減ったことだけ書く(初めてのときは書かない)
  const sub = rarity === 'SECRET'
    ? isNew ? '<span class="mark o">見たことのない1枚。</span>図鑑に入りました。'
      : `もう持ってた。<span class="mark o">かけら ${totalShards - shardsGained} → ${totalShards}</span>。`
    : isNew ? '<span class="mark o">はじめての1枚。</span>図鑑に入りました。'
      : `もう持ってた。<span class="mark o">かけら +${shardsGained}</span>(合計 ${totalShards})。`;
  return `<div class="res-wrap"><div class="res">
    <div class="stamp ${rarity}"><span>${stampLabel(rarity)}</span></div>
    <h2>出た。</h2>
    <div class="sub">${sub}</div>
    <div class="rays">${cardHtml(card, rarity, 'big', tint)}</div>
    ${resultActs(hold)}
  </div></div>`;
}

const RANK: Record<CardRarity, number> = { NORMAL: 0, RARE: 1, SUPER_RARE: 2, SECRET: 3 };

export interface MultiItem { face: CardFace; rarity: CardRarity; isNew: boolean; shardsGained: number }

/**
 * まとめて回した結果。いちばん珍しい1枚を大きく、全部を小さく4列で並べる(バス停カードなので絵の色味は変えない)。
 * 小さいカードを押すと、そのカード(pick 番目)を大きく出す。スタンプは大きいカードの珍しさ。文は全体のまとめなので変えない
 */
export function multiResultScreen(items: MultiItem[], totalShards: number, pick: number | null, hold = false): string {
  // 同じ珍しさなら、はじめての1枚を大きく見せる
  const best = items.reduce((a, b) => RANK[b.rarity] > RANK[a.rarity] || (RANK[b.rarity] === RANK[a.rarity] && b.isNew && !a.isNew) ? b : a);
  const newCount = items.filter((i) => i.isNew).length;
  const secrets = items.filter((i) => i.rarity === 'SECRET');
  // 裏カードが出た回は、かけらが途中で0や半分になるので「+◯」ではなく、回す前と後の数を書く(かぶったときだけ)
  const before = totalShards - items.reduce((n, i) => n + i.shardsGained, 0);
  const gained = items.reduce((n, i) => n + Math.max(0, i.shardsGained), 0);
  const shardText = secrets.some((i) => !i.isNew) ? `かけら ${before} → ${totalShards}。`
    : secrets.length > 0 ? '' : gained > 0 ? `かけら +${gained}(合計 ${totalShards})。` : '';
  const tag = (i: MultiItem) => i.rarity === 'SECRET' ? '<span class="new">???</span>' : i.isNew ? '<span class="new">NEW</span>' : `かけら+${i.shardsGained}`;
  const shown = pick != null && items[pick] ? items[pick] : best;
  const tiles = items.map((i, n) => `<button class="m-tile ${i.isNew ? '' : 'dup'} ${i === shown ? 'on' : ''}" data-act="result-pick" data-i="${n}" aria-pressed="${i === shown}" aria-label="${esc(i.face.name)}を大きく見る">
      ${cardHtml(i.face, i.rarity, 'sm', false)}
      <div class="m-tag">${tag(i)}</div>
    </button>`).join('');
  return `<div class="res-wrap"><div class="res">
    <div class="stamp ${shown.rarity}"><span>${stampLabel(shown.rarity)}</span></div>
    <h2>${items.length}回、出た。</h2>
    <div class="sub">${newCount > 0 ? `<span class="mark o">はじめて ${newCount}枚。</span>` : 'ぜんぶ、もう持ってた。'}${shardText}</div>
    <div class="rays">${cardHtml(shown.face, shown.rarity, 'big', false)}</div>
    <div class="m-grid">${tiles}</div>
    ${resultActs(hold)}
  </div></div>`;
}

/** バス停の「回す」を押したとき、ほかにも回せるバス停があれば出す */
export function chooserSheet(spotName: string, count: number): string {
  return `<div class="sheet-bg" data-act="chooser-cancel"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="回し方を選ぶ">
      <h3>どう回す?</h3>
      <p>回せるバス停が、いま ${count}か所。</p>
      <button class="btn" data-act="spin-one">${icon('capsule')}${esc(spotName)}だけ回す</button>
      <button class="btn mustard" data-act="spin-all">${icon('capsule')}バス停 ${count}か所をまとめて回す</button>
      <button class="btn paper" data-act="chooser-cancel">やめる</button>
    </div>`;
}

export interface PassRouteView {
  minutes: number;
  chips: { mode: string; label: string; on: boolean; disabled: boolean }[];
  rows: { i: number; title: string; sub: string; min: number; count: number; sel: boolean }[];
  mapSvg: string;
}

/**
 * 閉じている間の遠い移動で、通った道を選ぶ。使った乗り物を押して切り替え、合う道を一覧から選ぶ。
 * 選んだ道に、地図の線と通過になる場所が変わる。最初は推測した道が選んである
 */
export function passRouteSheet(v: PassRouteView): string {
  const picked = v.rows.some((r) => r.sel);
  return `<div class="sheet-bg"></div>
    <div class="sheet panel route-sheet" role="dialog" aria-modal="true" aria-label="通った道を選ぶ">
      <div>
        <h3>どの道で来た?</h3>
        <p>アプリを閉じていた${v.minutes}分の移動。通った道を選ぶと、その道すじの駅・バス停が通過になります。</p>
        <div class="chips" role="group" aria-label="使った乗り物">
          ${v.chips.map((m) => `<button class="chip" data-act="pass-chip" data-m="${m.mode}" aria-pressed="${m.on}" ${m.disabled ? 'disabled' : ''}>${esc(m.label)}</button>`).join('')}
        </div>
      </div>
      ${v.rows.length ? `<div class="route-map">${v.mapSvg}</div>` : ''}
      <div class="route-list" role="radiogroup" aria-label="通った道の候補">
        ${v.rows.length ? v.rows.map((r) => `<button class="route-row" role="radio" aria-checked="${r.sel}" data-act="pass-pick" data-i="${r.i}">
          <b>${esc(r.title)}</b><span class="route-min">約${r.min}分</span>
          <small>${esc(r.sub)}</small><small class="route-count">通過 ${r.count}か所</small></button>`).join('') : `<p class="route-empty">${v.chips.some((m) => m.on) ? 'この乗り物だけで行ける道は見つかりません' : '使った乗り物を選んでください'}</p>`}
      </div>
      <button class="btn" data-act="pass-mode" ${picked ? '' : 'disabled'}>この道で決める</button>
      <button class="btn paper" data-act="pass-mode-unknown">わからない</button>
    </div>`;
}

const ownedRarities = (collection: SaveData['collection'], spotId: string) => RARITIES.filter((r) => collection[stationItemId(spotId, r)]);
const ox = (have: Rarity[]) => RARITIES.map((r) => have.includes(r) ? '<span class="o">○</span>' : '<span class="x">×</span>').join('');

export type ZukanTab = 'station' | 'bus' | 'line' | 'secret';

/** 持っている裏カード。図鑑には手に入れた順に並べる */
export interface SecretFace extends CardFace { itemId: string }

const zukanLead = (owned: number, total: number, where: string) =>
  owned === total ? '<span class="mark">ぜんぶ、集めた。</span>' : owned === 0 ? `${where}の近くで、回してみる。` : '<span class="mark">まだ、たくさんある。</span>';

/** 裏カードの切り替え「???」は、1枚でも持っているときだけ出す。全部で何種あるかは見せない */
export function zukanScreen(
  tab: ZukanTab, stations: Spot[], cards: Record<string, StationCard>, common: CommonCard[], secrets: SecretFace[], collection: SaveData['collection'], progress: Progress[],
): string {
  const stTotal = stations.length * RARITIES.length;
  const stOwned = stations.reduce((n, s) => n + ownedRarities(collection, s.id).length, 0);
  const busOwned = common.filter((c) => collection[c.itemId]).length;
  const tabBtn = (t: ZukanTab, label: string, n: number, of: number | null) =>
    `<button class="z-tab" data-act="zukan-tab" data-z="${t}" aria-pressed="${t === tab}">${label}<small>${of == null ? `${n}枚` : `${n} / ${of}`}</small></button>`;
  const full = progress.filter((p) => p.total > 0 && p.done >= p.total).length;
  const count = tab === 'secret' ? `${secrets.length}<small>枚</small>`
    : tab === 'station' ? `${stOwned}<small> / ${stTotal}枚</small>`
      : tab === 'line' ? `${full}<small> / ${progress.length}</small>` : `${busOwned}<small> / ${common.length}枚</small>`;
  const body = tab === 'secret' ? secretTiles(secrets)
    : tab === 'station' ? stationTiles(stations, cards, collection, stOwned, stTotal, progress)
      : tab === 'line' ? progressList(progress) : busTiles(common, collection, busOwned);
  return `<div class="z-top"><h2>図鑑</h2><div class="count">${count}</div></div>
    <div class="z-tabs ${secrets.length ? 'four' : ''}">${tabBtn('station', '駅', stOwned, stTotal)}${tabBtn('bus', 'バス停', busOwned, common.length)}${tabBtn('line', '路線', full, progress.length)}${secrets.length ? tabBtn('secret', '???', secrets.length, null) : ''}</div>
    ${body}`;
}

function secretTiles(secrets: SecretFace[]): string {
  const tiles = secrets.map((c) => `<button class="tile" data-act="detail" data-item="${esc(c.itemId)}" aria-label="${esc(c.name)}">
      ${cardHtml(c, 'SECRET', 'sm', false)}<div class="sn">${esc(c.name)}</div>
    </button>`).join('');
  return `<div class="z-lead">${secrets.length}枚、見つけた。</div>
    <div class="grid grid4">${tiles}</div>`;
}

export function secretDetailScreen(card: SecretFace, count: number): string {
  return `<div class="detail">
    <h2>${esc(card.name)}</h2>
    ${cardHtml(card, 'SECRET', 'big', false)}
    <p class="say" style="text-align:center">${count}枚、持っている。</p>
    <div class="acts"><button class="btn paper" data-act="close-detail">図鑑に戻る</button></div>
  </div>`;
}

/** 駅は市ごとに見出しを付けて分け、市の中は番号順 */
function stationTiles(stations: Spot[], cards: Record<string, StationCard>, collection: SaveData['collection'], owned: number, total: number, progress: Progress[]): string {
  const order = Object.keys(cards);
  const tile = (s: Spot) => {
    const have = ownedRarities(collection, s.id);
    const best = have[have.length - 1];
    return `<button class="tile ${best ? '' : 'none'}" data-act="detail" data-spot="${esc(s.id)}" aria-label="${esc(s.name)}">
      ${best ? cardHtml(cards[s.id], best, 'sm') : placeholderHtml(cards[s.id].number)}
      <div class="sn">${esc(s.name)}</div>
      <div class="ox" aria-label="${have.map((r) => RARITY_LABEL[r]).join('・') || 'まだなし'}">${ox(have)}</div>
    </button>`;
  };
  const groups = ['八王子市', ...NEIGHBOR_CITIES].map((city) => {
    const list = stations.filter((s) => (s.city ?? '八王子市') === city).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const pr = progress.find((p) => p.key === `city:${city}`);
    return list.length ? `<h3 class="z-city">${city}<small>${pr ? `行った ${pr.done} / ${pr.total}駅` : `${list.length}駅`}</small></h3><div class="grid">${list.map(tile).join('')}</div>` : '';
  }).join('');
  return `<div class="z-lead">${stations.length}駅 × 3段階。${zukanLead(owned, total, '駅')}</div>${groups}`;
}

/** 路線と市ごとの「行った駅 / 全部の駅」。全部まわるとかけらがもらえる */
function progressList(progress: Progress[]): string {
  const row = (p: Progress) => {
    const full = p.total > 0 && p.done >= p.total;
    const pc = p.total ? Math.floor((p.done * 100) / p.total) : 0;
    return `<button class="prog ${full ? 'full' : ''}" data-act="prog-detail" data-key="${esc(p.key)}" aria-label="${esc(p.name)}の駅を見る">
      <div class="prog-h"><b>${esc(p.name)}</b><span>${p.done} / ${p.total}駅 ${pc}%</span></div>
      <div class="meter" role="img" aria-label="${pc}%"><i style="width:${pc}%"></i></div>
      <div class="prog-f">${full ? `全部まわった。かけら +${p.reward}` : `あと${p.total - p.done}駅で、かけら +${p.reward}`}</div>
    </button>`;
  };
  const lines = progress.filter((p) => p.kind === 'line'), cities = progress.filter((p) => p.kind === 'city');
  const fullOf = (l: Progress[]) => l.filter((p) => p.total > 0 && p.done >= p.total).length;
  return `<div class="z-lead">駅を全部まわると、1駅につきかけら${CONFIG.completeShardsPerStation}個。路線 ${fullOf(lines)} / ${lines.length}、市 ${fullOf(cities)} / ${cities.length}。押すと、駅ごとの様子が見られる。</div>
    <h3 class="z-city">路線<small>電車</small></h3>${lines.map(row).join('')}
    <h3 class="z-city">市<small>駅だけ</small></h3>${cities.map(row).join('')}`;
}

/** バス停カードは番号順に4列。持っていないカードも、珍しさだけは見せる */
function busTiles(common: CommonCard[], collection: SaveData['collection'], owned: number): string {
  const tiles = common.map((c) => {
    const entry = collection[c.itemId];
    return `<button class="tile ${entry ? '' : 'none'}" data-act="detail" data-item="${esc(c.itemId)}" aria-label="${entry ? esc(c.name) : `${esc(c.number)} まだなし`}">
      ${entry ? cardHtml(c, c.rarity, 'sm', false) + `<div class="sn">${esc(c.name)}</div>` : placeholderHtml(c.number)}
      <div class="ox"><span class="rl"><i class="dot ${c.rarity}"></i>${RARITY_LABEL[c.rarity].replace('スーパー', 'スーパー<wbr>')}</span></div>
    </button>`;
  }).join('');
  return `<div class="z-lead">どのバス停でも出る${common.length}枚。${zukanLead(owned, common.length, 'バス停')}</div>
    <div class="grid grid4">${tiles}</div>`;
}

export function busDetailScreen(card: CommonCard, collection: SaveData['collection']): string {
  const entry = collection[card.itemId];
  return `<div class="detail">
    <h2>${entry ? esc(card.name) : `${esc(card.number)} まだなし`}</h2>
    ${entry ? cardHtml(card, card.rarity, 'big', false) : `<div class="big">${placeholderHtml(card.number)}</div>`}
    <p class="say" style="text-align:center"><i class="dot ${card.rarity}"></i>${RARITY_LABEL[card.rarity]}。${entry ? `${entry.count}枚、持っている。` : 'バス停で、回す。'}</p>
    <div class="acts"><button class="btn paper" data-act="close-detail">図鑑に戻る</button></div>
  </div>`;
}

/** 駅の詳細。shardSpin なら(行ったことがあり、かけらが足りる)かけらで回すボタンを出す */
export function detailScreen(spot: Spot, card: StationCard, collection: SaveData['collection'], shardSpin: boolean): string {
  const have = ownedRarities(collection, spot.id);
  const best = have[have.length - 1];
  const trio = RARITIES.map((r) => {
    const entry = collection[stationItemId(spot.id, r)];
    return `<div>${entry ? cardHtml(card, r, 'sm') : placeholderHtml(card.number)}<div class="lbl">${RARITY_LABEL[r]}<br>${entry ? `<span class="o">○</span> ${entry.count}枚` : '<span class="x">×</span>'}</div></div>`;
  }).join('');
  return `<div class="detail">
    <h2>${best ? esc(card.name) : `${esc(spot.name)}駅`}</h2>
    ${best ? cardHtml(card, best, 'big') : `<div class="big">${placeholderHtml(card.number)}</div>`}
    ${best ? '' : `<p class="where">${[cityOf(spot), LINES.filter((l) => l.stations.includes(spot.name)).map((l) => l.name).join('・')].filter(Boolean).map(esc).join(' / ')}</p>
    <p class="say" style="text-align:center">${esc(spot.name)}駅の近くで、回す。</p>`}
    <div class="trio">${trio}</div>
    <div class="acts">
      ${shardSpin ? `<button class="btn mustard" data-act="shard-spin" data-spot="${esc(spot.id)}">${icon('shard')}かけら${CONFIG.shardSpinCost}個で回す</button>` : ''}
      <button class="btn paper" data-act="close-detail">図鑑に戻る</button>
    </div>
  </div>`;
}

/** かけらで回す前にたずねるシート */
export function shardSpinSheet(stationName: string, shards: number): string {
  return `<div class="sheet-bg" data-act="shard-cancel"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="かけらで回す">
      <h3>かけらで回す?</h3>
      <p>かけら${CONFIG.shardSpinCost}個を使って、${esc(stationName)}駅のガチャを一回まわす。<br>かけら ${shards} → ${shards - CONFIG.shardSpinCost}</p>
      <button class="btn" data-act="shard-spin-go">${icon('capsule')}回す</button>
      <button class="btn paper" data-act="shard-cancel">やめる</button>
    </div>`;
}

const MEMBER_LABEL = { visited: '行った', friend: '友達の駅で手に入れた', none: 'まだ' } as const;

/** 路線・市の行を押したときの、駅ごとの様子。友達の駅で手に入れただけの駅は、行った駅には数えない */
export function progressSheet(p: Progress): string {
  const rows = p.members.map((m) => `<li class="mb ${m.state}"><span class="mk">${m.state === 'visited' ? '○' : m.state === 'friend' ? '△' : '×'}</span><span class="mn">${esc(m.name)}</span><span class="ml">${MEMBER_LABEL[m.state]}</span></li>`).join('');
  const hasFriend = p.members.some((m) => m.state === 'friend');
  return `<div class="sheet-bg" data-act="prog-close"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="${esc(p.name)}の駅">
      <h3>${esc(p.name)}</h3>
      <p>行った駅 ${p.done} / ${p.total}駅</p>
      <ul class="mb-list">${rows}</ul>
      ${hasFriend ? '<p>友達の駅で手に入れた駅は、本当に行くまで「行った」に数えない。</p>' : ''}
      <button class="btn paper" data-act="prog-close">とじる</button>
    </div>`;
}

/** 自分のQR。svg は qrcode-generator が作った絵 */
export function friendShowSheet(svg: string): string {
  return `<div class="sheet-bg" data-act="friend-close"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="自分のQR">
      <h3>自分のQR</h3>
      <p>友達に読み取ってもらう。自分が回した駅の印だけが入っていて、名前や日時、カードは入っていない。</p>
      <div class="qr-box" role="img" aria-label="自分のQRコード">${svg}</div>
      <button class="btn paper" data-act="friend-close">とじる</button>
    </div>`;
}

/** 友達のQRを読むシート。映像は main.ts が video に流す */
export function friendScanSheet(): string {
  return `<div class="sheet-bg" data-act="friend-scan-close"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="友達のQRを読む">
      <h3>友達のQRを読む</h3>
      <p id="qr-msg">友達の画面のQRを、枠の中に入れる。</p>
      <div class="qr-video-box"><video id="qr-video" playsinline muted></video></div>
      <button class="btn paper" data-act="friend-scan-close">とじる</button>
    </div>`;
}

/** 友達の駅を回す前の確認。候補からランダムに1駅だけ回り、残りは消える。週に1回しか回せない */
export function friendConfirmSheet(count: number): string {
  return `<div class="sheet-bg" data-act="friend-cancel"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="友達の駅を回す">
      <h3>友達の駅を回す?</h3>
      <p>候補の${count}駅から、ランダムに1駅を回す。回さなかった候補は消える。回せるのは週に1回で、次は来週の月曜から。</p>
      <button class="btn" data-act="friend-spin-go">${icon('capsule')}1駅を回す</button>
      <button class="btn paper" data-act="friend-cancel">やめる</button>
    </div>`;
}

/** 初めて開いたときと、設定の「遊び方を見る」で出すシート */
export function howtoSheet(): string {
  return `<div class="sheet-bg" data-act="howto-close"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="遊び方">
      <h3>遊び方</h3>
      <ol class="shard-uses">
        <li>駅やバス停の${CONFIG.enterRadiusM}m以内に行く。行った場所は、その日のうちはどこからでも回せる。</li>
        <li>立ち止まって、ホームの「回す」を押す。</li>
        <li>出たカードは、図鑑に集まる。</li>
      </ol>
      <button class="btn mustard" data-act="howto-close">とじる</button>
    </div>`;
}

/** 開いたときに出す、たくさん移動してもらえるかけらの知らせ。押す(背景も)と足す */
export function walkShardsSheet(items: DayKm[], shards: number, today: string): string {
  const label = (date: string) => {
    if (date === today) return '今日';
    const [, m, d] = date.split('-').map(Number);
    return `${m}月${d}日`;
  };
  const rows = items.map((e) => `<li>${label(e.date)}は ${e.km}km分<b>${e.km * CONFIG.walkShardsPerKm}個</b></li>`).join('');
  return `<div class="sheet-bg" data-act="walk-shards-claim"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="たくさん移動したかけら">
      <h3>たくさん移動した</h3>
      <p>1日に${CONFIG.walkShardFreeKm}kmより多く移動すると、超えた1kmごとにかけら${CONFIG.walkShardsPerKm}個。</p>
      <ul class="shard-uses">${rows}</ul>
      <p>かけらを<b>${shards}個</b>もらえる。</p>
      <button class="btn mustard" data-act="walk-shards-claim">受け取る</button>
    </div>`;
}

/** ホームのかけらを押したときの、使い道のシート。2つ目は伏せる */
export function shardInfoSheet(): string {
  return `<div class="sheet-bg" data-act="shard-info-close"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="かけらの使い道">
      <h3>かけらの使い道</h3>
      <ol class="shard-uses">
        <li>行ったことのある駅なら、その場にいなくても、かけら${CONFIG.shardSpinCost}個でガチャを一回まわせる。図鑑で駅を開くと、ボタンが出る。</li>
        <li>???</li>
      </ol>
      <p>路線や市の駅を全部まわると、1駅につきかけら${CONFIG.completeShardsPerStation}個もらえる。図鑑の「路線」で見られる。</p>
      <p>1日に${CONFIG.walkShardFreeKm}kmより多く移動すると、1kmごとにかけら${CONFIG.walkShardsPerKm}個もらえる(${CONFIG.walkShardMaxKm}kmまで)。</p>
      <p>持っているカードがまた出ると、かけらになる。</p>
      <div class="shard-gain">${RARITIES.map((r) => `<span><i class="dot ${r}"></i>${RARITY_LABEL[r]}<b>${CONFIG.shardsFor[r]}個</b></span>`).join('')}</div>
      <button class="btn paper" data-act="shard-info-close">とじる</button>
    </div>`;
}

const GPS_MODES: [GpsMode, string, string][] = [
  ['slow', `${CONFIG.gpsSlowIntervalMs / 1000}秒ごと`, `時速${CONFIG.gpsMediumKmh}km未満`],
  ['medium', `${CONFIG.gpsMediumIntervalMs / 1000}秒ごと`, `${CONFIG.gpsMediumKmh}〜${CONFIG.gpsFastKmh}km`],
  ['continuous', '測り続ける', `${CONFIG.gpsFastKmh}km以上`],
];

/** 今の位置の取り方を1行で(iPhoneで切り替わるかを確かめる用) */
function gpsModeLine(gpsMode: GpsMode | 'sim' | null): string {
  if (!gpsMode) return '';
  if (gpsMode === 'sim') return '<p>位置の取り方: 位置シミュレーター</p>';
  const [, label, pace] = GPS_MODES.find(([m]) => m === gpsMode)!;
  return `<p>位置の取り方: <b>${label}</b>(${pace})</p>`;
}

/** 設定のログインの欄に出す状態。null のときは欄ごと出さない(ログインを使えない場所) */
export interface CloudView {
  signedIn: boolean;
  email: string | null;
  state: 'idle' | 'syncing' | 'ok' | 'error';
  /** 最後にサーバーと合わせ終えた時刻(epoch ミリ秒) */
  syncedAt: number | null;
  error: string | null;
}

/** 残す記録を選ぶ窓に並べる、片方の中身。保存時刻が分からなければ 0 */
export interface RecordSummary { cards: number; shards: number; spins: number; savedAt: number }

const whenText = (t: number) => (t ? `${new Date(t).getMonth() + 1}月${new Date(t).getDate()}日 ${hhmm(t)}` : '不明');

/** どちらの記録を残すか。step が null なら選ぶ画面、選んだあとは消える方を確かめる画面。背景を押しても閉じない */
export function cloudChoiceSheet(server: RecordSummary, device: RecordSummary, step: 'server' | 'device' | null, busy: boolean): string {
  const open = `<div class="sheet-bg"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="残す記録を選ぶ">`;
  if (step) {
    const lost = step === 'server' ? 'この端末' : 'サーバー';
    return `${open}
      <h3>${lost}の記録は消えます</h3>
      <p>${step === 'server' ? 'サーバー' : 'この端末'}の記録を残します。${lost}の記録は元に戻せません。</p>
      ${step === 'server' ? '<button class="btn mustard" data-act="export">先に書き出す</button>' : ''}
      <button class="btn" data-act="cloud-choose-go" style="margin-top:12px"${busy ? ' disabled' : ''}>${lost}の記録を消して進む</button>
      <button class="btn paper" data-act="cloud-choose-back" style="margin-top:12px">戻る</button>
    </div>`;
  }
  const row = (label: string, a: string | number, b: string | number) => `<tr><th>${label}</th><td>${a}</td><td>${b}</td></tr>`;
  return `${open}
      <h3>どちらの記録を残しますか</h3>
      <p>この端末とサーバーで、記録が違います。選ばなかった方は消えます。</p>
      <table class="choice">
        <tr><th></th><th>サーバー</th><th>この端末</th></tr>
        ${row('カード', server.cards, device.cards)}
        ${row('かけら', server.shards, device.shards)}
        ${row('回した回数', server.spins, device.spins)}
        ${row('最後の変化', whenText(server.savedAt), whenText(device.savedAt))}
      </table>
      <button class="btn mustard" data-act="cloud-choose" data-which="server">サーバーの記録を残す</button>
      <button class="btn paper" data-act="cloud-choose" data-which="device" style="margin-top:12px">この端末の記録を残す</button>
      <button class="btn paper" data-act="cloud-choose-cancel" style="margin-top:12px">やめる(ログアウト)</button>
    </div>`;
}

/**
 * 記録の無いアカウントでログインしたとき、この端末の記録をどうするか。step が 'fresh' なら、消えるものを確かめる画面。
 * 「この端末の記録を保存する」は失うものが無いので、確かめずに進む。背景を押しても閉じない
 */
export function cloudNewAccountSheet(device: RecordSummary, step: 'fresh' | null, busy: boolean): string {
  const open = `<div class="sheet-bg"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="この端末の記録をどうするか">`;
  if (step) {
    return `${open}
      <h3>この端末の記録は消えます</h3>
      <p>カード・かけら・回した回数・日記などの記録を消して、新しく始めます。元に戻せません。</p>
      <button class="btn mustard" data-act="export">先に書き出す</button>
      <button class="btn" data-act="cloud-choose-go" style="margin-top:12px"${busy ? ' disabled' : ''}>記録を消して新しく始める</button>
      <button class="btn paper" data-act="cloud-choose-back" style="margin-top:12px">戻る</button>
    </div>`;
  }
  return `${open}
      <h3>記録のないアカウントです</h3>
      <p>この端末の記録(カード${device.cards}枚・かけら${device.shards}個・回した回数${device.spins}回)を、このアカウントに保存するか、新しく始めるかを選んでください。</p>
      <button class="btn mustard" data-act="cloud-save-device"${busy ? ' disabled' : ''}>この端末の記録を、このアカウントに保存する</button>
      <button class="btn paper" data-act="cloud-choose" data-which="fresh" style="margin-top:12px">新しく始める</button>
      <button class="btn paper" data-act="cloud-choose-cancel" style="margin-top:12px">やめる(ログアウト)</button>
    </div>`;
}

const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;

/** 設定の1行。act を押す行は右に「›」を出す */
const setRow = (act: string, label: string, sub = '') =>
  `<button class="set-row" data-act="${act}"><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><i aria-hidden="true">›</i></button>`;

function cloudRows(c: CloudView): string {
  if (!c.signedIn) return setRow('cloud-login-ask', 'Googleでログインする', '任意。記録をサーバーに保存して、別の端末でも続けられる');
  const line = c.state === 'error' ? `保存できていません。${esc(c.error ?? '')}あとで自動でやり直します。`
    : c.state === 'syncing' ? 'サーバーと合わせています。'
    : c.syncedAt ? `サーバーに保存しています(最後に合わせた時刻 ${hhmm(c.syncedAt)})。` : '';
  return `<div class="set-row info"><span>ログイン中<small>${esc(c.email ?? 'Googleアカウント')}</small><small role="status">${line}</small></span></div>
    ${setRow('cloud-logout', 'ログアウト')}
    ${setRow('cloud-delete-ask', 'サーバーの記録を消す')}`;
}

/** ログインの前に、何を預かるかを知らせる。ここで押した「ログインする」が、そのままログインの小窓を開く */
export function cloudLoginSheet(policyUrl: string): string {
  return `<div class="sheet-bg" data-act="cloud-login-cancel"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="ログインの前に">
      <h3>ログインの前に</h3>
      <p>ログインすると、次の情報を、運営者(DropForge)のサーバーに預けます。</p>
      <ul class="shard-uses">
        <li>Googleアカウントのメールアドレス</li>
        <li>集めたカード・かけら・回した回数、回した駅・バス停とその日時、日記とコメント</li>
      </ul>
      <p>今いる場所そのものは預けません。預けた記録は、別の端末で続きから遊ぶためだけに使います。設定の「サーバーの記録を消す」でいつでも消せます。</p>
      <p>中学生・高校生の人は、保護者の人と相談してからログインしてください。ログインしなくても、全部遊べます。</p>
      <p>この端末とサーバーに違う記録があるときは、どちらを残すかを選びます。選ばなかった記録は消えます。</p>
      <p><a href="${esc(policyUrl)}" target="_blank" rel="noopener">プライバシーポリシーを読む</a></p>
      <button class="btn mustard" data-act="cloud-login-go">ログインする</button>
      <button class="btn paper" data-act="cloud-login-cancel" style="margin-top:12px">やめる</button>
    </div>`;
}

/** サーバーの記録を消す前の確認。押すと、もう一度ログインの小窓が開く(アカウントを消すには直前のログインが要るため) */
export function cloudDeleteSheet(): string {
  return `<div class="sheet-bg" data-act="cloud-delete-cancel"></div>
    <div class="sheet panel" role="dialog" aria-modal="true" aria-label="サーバーの記録を消す">
      <h3>サーバーの記録を消しますか</h3>
      <p>サーバーに預けた記録と、このアプリのログインを消します。元に戻せません。</p>
      <p>この端末の中の記録は消えません。続きはこの端末で遊べます。</p>
      <p>確かめのため、もう一度Googleのログインの画面が開きます。</p>
      <button class="btn" data-act="cloud-delete-go">消す</button>
      <button class="btn paper" data-act="cloud-delete-cancel" style="margin-top:12px">やめる</button>
    </div>`;
}

/** 設定に出す「いつもの道」の1行 */
export interface UsualView { key: string; label: string; sub: string }

export function settingsScreen(
  save: SaveData, pendingImport: { data: SaveData; fileName: string } | null, cardCount: number, version: string, gpsMode: GpsMode | 'sim' | null,
  drawPassLines: boolean, passLogLines: string[], cloud: CloudView | null, moreOpen: boolean, usual: UsualView[] = [],
): string {
  const confirm = pendingImport
    ? `<div class="panel">
        <h4>この記録で、上書きしますか。</h4>
        <p>「${esc(pendingImport.fileName)}」のカード ${Object.keys(pendingImport.data.collection).length}枚・かけら ${pendingImport.data.shards} で、今の記録を置き換えます。今の記録は消えます。</p>
        <button class="btn" data-act="import-apply">上書きする</button>
        <button class="btn paper" data-act="import-cancel" style="margin-top:12px">やめる</button>
      </div>`
    : '';
  const group = (title: string, rows: string) => `<h3 class="set-h">${title}</h3><div class="panel set-list">${rows}</div>`;
  const usualGroup = usual.length === 0 ? '' : group('いつもの道', `<div class="set-row info"><span>同じ経路を続けて選んだ道は、次から聞かずに決める<small>この端末の中だけに保存する。サーバーにも書き出しにも入らない。場所の座標は持たない</small></span></div>
      ${usual.map((u) => `<button class="set-row" data-act="usual-forget" data-key="${esc(u.key)}"><span>${esc(u.label)}<small>${esc(u.sub)}</small></span><b>消す</b></button>`).join('')}
      ${setRow('usual-clear', 'いつもの道をすべて消す')}`);
  const more = !moreOpen ? '' : `<div class="panel set-list">
      <button class="set-row" data-act="toggle-pass-lines" aria-pressed="${drawPassLines}"><span>推測した道を地図に描く<small>閉じている間に通ったと推測した道を、点線で描く(今日の分)</small></span><b>${drawPassLines ? 'オン' : 'オフ'}</b></button>
      <div class="set-row info pass-log"><span>閉じている間の通過の記録(新しい順)<pre>${passLogLines.length ? passLogLines.map(esc).join('\n') : 'まだありません'}</pre></span></div>
    </div>
    <div class="foot">
      ${gpsModeLine(gpsMode)}
      <p>駅・バス停の位置と地図: © OpenStreetMap contributors。駅・バス停の位置のデータは ODbL(Open Database License)のもとで提供しています。</p>
      <p>書体: Yusei Magic、Zen Maru Gothic(SIL Open Font License 1.1)。</p>
    </div>`;
  return `<div class="settings">
    <h2>設定</h2>
    <div class="panel"><div class="stats">
      <div><b>${cardCount}</b><span>カード</span></div>
      <div><b>${save.shards}</b><span>かけら</span></div>
      <div><b>${save.totalSpins}</b><span>回した回数</span></div>
    </div></div>
    ${group('遊ぶ', setRow('howto', '遊び方を見る') + setRow('notes', '注意事項', 'まちがえやすいところのまとめ'))}
    ${group('記録', `${cloud ? cloudRows(cloud) : ''}
      ${setRow('export', '記録を書き出す', 'ファイルに保存する。機種変更や控えに')}
      <label class="set-row file-label"><span>記録を読み込む<small>戻す前に確認が出る</small></span><i aria-hidden="true">›</i><input type="file" accept="application/json,.json" data-act="import-file"></label>`)}
    ${confirm}
    ${usualGroup}
    ${group('アプリ', `${setRow('reload', '最新版にする', '新しい版が出ないときに。記録は消えない')}
      <div class="set-row info"><span>版</span><b>ベータ版 ${esc(version)}</b></div>`)}
    <button class="sec fold" data-act="more" aria-expanded="${moreOpen}"><span>その他<i aria-hidden="true">${moreOpen ? '▲' : '▼'}</i></span></button>
    ${more}
  </div>`;
}

const km1 = (m: number) => `${m / 1000}km`;

/** 使ううえで誤解しやすいこと。かけらの使い道は書かない(企画で説明しないと決めている。裏カードを持ってからは SECRET_NOTE を足す) */
const NOTES: [string, string[]][] = [
  ['回す権利', [
    `範囲(${CONFIG.enterRadiusM}m)に入ると、その場所の回す権利がもらえる。権利はその日のうちだけ。日付が変わると消える。`,
    '範囲の外で回すと、その場所の範囲を出たときの確率で引く。出たあとに歩いて確率が上がっても、その場所の確率は上がらない。',
    `同じ場所は、回してから${CONFIG.cooldownMs / 60000}分待つ。待ち時間が終わったあと、もう一度その範囲に入ると、また回せる。`,
    'アプリを閉じている間に通った駅・バス停は、次に開いたときに、前に開いていた場所との間の道すじを推測して「通過」として回せる。推測なので、通っていない場所が付いたり、通った場所が付かなかったりする。日付をまたいだ移動は推測しない。',
    `遠い移動(直線5km以上)と、長く閉じていた・候補が紛らわしい移動は、通ったと思う道の候補を並べるので、合っているものを選ぶ(推測した道が先に選んである)。同じ経路を${CONFIG.usualMinCount}回続けて選んだ道は、次から聞かずにその経路にする(最初から選んである経路のまま決めた答えは半分に数える。自動で決めた${CONFIG.usualRecheckEvery}回ごとに1回は聞き直す。端末の中だけで、設定の「いつもの道」で消せる)。近くて分かりやすい移動は聞かずに推測で決める。道すじが分からないときは、どのバス停かは決めずに「通過したバス停」の回数だけ付く。`,
  ]],
  ['確率と移動距離', [
    '移動距離は、アプリを開いている間に数える。閉じている間の移動は、次に開いたときに推測した道のりを足す。',
    '移動距離は、日付が変わると0に戻る。電車・バスの移動も数える。',
    `駅は、${km1(CONFIG.bonusStepM)}進むごとに、ノーマルの確率${CONFIG.bonusPerStepBp / 100}%がスーパーレアに移る。${km1(MAX_M)}で最大。レアの確率は変わらない。`,
    'バス停の確率は、移動距離では変わらない。',
    '止まっているときの位置の揺れは数えない。そのため、少しの移動は距離に入らないことがある。',
  ]],
  ['位置', [
    `位置の誤差が${CONFIG.accuracyLimitM}mより大きいときは、範囲に入ったかの判定に使わない。`,
    `歩いているときは${CONFIG.gpsSlowIntervalMs / 1000}秒ごとに位置を取る。範囲の端をかすめただけだと、入ったことにならないことがある。`,
  ]],
  ['カード', [
    '駅のカードは、その駅でしか出ない。バス停のカードは、どのバス停でも同じ120枚から出る。',
  ]],
  ['記録', [
    '記録は、この端末のブラウザの中にだけある。ブラウザのデータを消すと、記録も消える。機種変更のときは、書き出しと読み込みを使う。',
    'iPhone では、Safari で開いたときと、ホーム画面に追加したアプリとで、記録が別々になる。',
    '設定の「最新版にする」を押しても、記録は消えない。',
  ]],
  ['安全', [
    '範囲の外でも回せる。歩きながら画面を見ず、立ち止まってから回す。',
  ]],
];

/** 裏カードを1枚でも手に入れた人にだけ見せる説明(2026-10-23 ユーザー要望)。持つまでは存在を知らせない */
const SECRET_NOTE: [string, string[]] = ['???のカード', [
  'バス停で回すと、ごくまれに「???」のカードが出る。どの「???」が出るかは、バス停ごとに決まっている。駅では出ない。',
  'かけらが多いほど、出やすくなる。移動距離では変わらない。',
  '初めて出ると、かけらは0に戻る。もう持っている「???」のカードがまた出ると、かけらは半分になる。',
]];

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
/** YYYY-MM-DD を「11月12日(木)」にする */
const dateLabel = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}月${d}日(${WEEK[new Date(y, m - 1, d).getDay()]})`;
};

/** その日のコメント。editing なら入力欄、そうでなければ文章(あれば)と書くボタン */
function noteHtml(date: string, text: string, editing: boolean): string {
  if (editing) {
    return `<div class="panel diary-note">
      <h4>コメント</h4>
      <textarea id="diary-note" class="diary-input" rows="6" maxlength="${DIARY_NOTE_MAX}" placeholder="この日のこと(${DIARY_NOTE_MAX}文字まで)" aria-label="この日のコメント">${esc(text)}</textarea>
      <div class="diary-btns"><button class="btn cream" data-act="diary-note-cancel">やめる</button><button class="btn" data-act="diary-note-save" data-date="${date}">保存する</button></div>
    </div>`;
  }
  return `<div class="panel diary-note">
    <h4>コメント</h4>
    ${text ? `<p class="diary-text">${esc(text)}</p>` : '<p class="diary-empty">まだ書いていません。</p>'}
    <button class="btn paper" data-act="diary-note-edit">${text ? 'コメントを直す' : 'コメントを書く'}</button>
  </div>`;
}

/** 日記。date が null なら日ごとの一覧、日付があればその日の回した場所を回した順に並べる(時刻は出さない) */
export function diaryScreen(days: DiaryDay[], date: string | null, spotOf: (id: string) => Spot | undefined, notes: DiaryNotes, editing: boolean): string {
  const day = date ? days.find((d) => d.date === date) : undefined;
  if (day) {
    const rows = day.entries.map((e) => {
      const spot = spotOf(e.spotId);
      const name = e.spotId === BUS_PASS_SPOT ? '通過したバス停' : spot ? (spot.kind === 'station' ? `${spot.name}駅` : spot.name) : 'わからない場所';
      const tag = spot?.kind === 'bus_stop' ? '<span class="pass-tag">バス</span>' : '';
      return `<div class="diary-row"><span class="name">${esc(name)}${tag}</span></div>`;
    }).join('');
    return `<div class="settings diary">
      <button class="back-fixed" data-act="diary-back">← 日記に戻る</button>
      <h2>${dateLabel(day.date)}</h2>
      <div class="panel diary-list">${rows}</div>
      ${noteHtml(day.date, notes[day.date] ?? '', editing)}
    </div>`;
  }
  const list = days.map((d) =>
    `<button class="diary-day" data-act="diary-day" data-date="${d.date}"><span>${dateLabel(d.date)}</span><span class="n">${d.entries.length}回</span></button>`).join('');
  return `<div class="settings diary">
    <h2>日記</h2>
    ${days.length ? list : '<p class="say">ガチャを回すと、ここに日ごとにたまります。</p>'}
  </div>`;
}

/** ログインできる場所では、記録の置き場所の説明が変わる */
const CLOUD_RECORD_NOTES = [
  '記録は、この端末のブラウザの中にある。Googleでログインすると、回した駅・バス停と日時を含む記録を、サーバーにも預ける(今いる場所は預けない)。',
  'ログインしたとき、この端末とサーバーに違う記録があれば、どちらを残すかを選ぶ。選ばなかった方は消える。',
  'ログインしていないと、ブラウザのデータを消すと記録も消える。機種変更のときは、ログインするか、書き出しと読み込みを使う。',
];

export function notesScreen(hasSecret: boolean, cloud = false): string {
  // 「カード」の次に入れる
  const at = NOTES.findIndex(([title]) => title === 'カード') + 1;
  const base: [string, string[]][] = cloud
    ? NOTES.map(([title, items]) => (title === '記録' ? [title, [...CLOUD_RECORD_NOTES, ...items.slice(1)]] : [title, items]))
    : NOTES;
  const notes = hasSecret ? [...base.slice(0, at), SECRET_NOTE, ...base.slice(at)] : base;
  // 長い画面なので、戻るボタンは左上に固定する(スクロールしても押せる)
  return `<div class="settings notes">
    <button class="back-fixed" data-act="close-notes">← 設定に戻る</button>
    <h2>注意事項</h2>
    ${notes.map(([title, items]) => `<div class="panel"><h4>${title}</h4><ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul></div>`).join('')}
  </div>`;
}
