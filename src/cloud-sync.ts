import { isPristine, mergeSaves, needsChoice, needsNewStartChoice, toRemoteJson } from './cloud-merge.ts';
import { emptySave, parseSave, type SaveData } from './store.ts';

export interface CloudUser { uid: string; email: string | null }
export interface RemoteDoc { json: string; savedAt: number }

/** サーバーとログインの道具。本物は cloud.ts(Firebase)、テストでは偽物に差し替える */
export interface CloudApi {
  /** ログインの状態が変わったとき(最初に前回のログインが戻ったときも)呼ばれる */
  onAuth(cb: (user: CloudUser | null) => void): void;
  /** ログインの小窓を開く。押した直後に呼ばないと、ブラウザに止められる */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  pull(uid: string): Promise<RemoteDoc | null>;
  push(uid: string, doc: RemoteDoc): Promise<void>;
  /** サーバーの記録とアカウントを消す(ログインし直しの小窓を開くので、押した直後に呼ぶ) */
  deleteAccount(uid: string): Promise<void>;
}

/** どちらの記録を残すかを選んでもらうときの材料。保存時刻が分からなければ 0 */
/**
 * kind: 'differ' は両方に記録があって中身が違うとき(サーバー / この端末)。
 * 'empty' は端末に記録があってサーバーが空のとき(この端末の記録を保存 / 新しく始める)。このとき remote は空の記録
 */
export type ChoiceKind = 'differ' | 'empty';
export type ChoiceWhich = 'server' | 'device' | 'fresh';
export interface Choice { kind: ChoiceKind; local: SaveData; localSavedAt: number; remote: SaveData; remoteSavedAt: number }

export interface SyncView {
  choice: Choice | null;
  user: CloudUser | null;
  state: 'idle' | 'syncing' | 'ok' | 'error';
  /** 最後にサーバーと合わせ終えた時刻(epoch ミリ秒) */
  syncedAt: number | null;
  error: string | null;
}

export interface SyncDeps {
  api: CloudApi;
  getSave(): SaveData;
  /** 合わせた記録をアプリに反映して端末に保存する */
  applySave(save: SaveData): void;
  /** この端末の記録を最後に変えた時刻。新しい方を選ぶのに使う。無ければ 0 */
  getSavedAt(): number;
  setSavedAt(t: number): void;
  /** 「ログインするを押したので、記録が違えば聞く」の印。閉じても残るよう端末に置く */
  getAsk(): boolean;
  setAsk(on: boolean): void;
  now(): number;
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
  onChange(): void;
  /** 変えてから送るまでの待ち(ms)と、続けて送る間隔の下限(ms) */
  debounceMs: number;
  minIntervalMs: number;
  /** 前回から、戻ったときに取り直すまでの下限(ms) */
  refreshMs: number;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 任意のログインで、記録をサーバーに保存する。端末の中の記録が本体で、サーバーは写し。
 * 送る前に必ずサーバーの記録を取って合わせる(他の端末の変更を、こちらの保存で消さないため)
 */
export function createCloudSync(deps: SyncDeps) {
  const { api } = deps;
  let user: CloudUser | null = null;
  let state: SyncView['state'] = 'idle';
  let syncedAt: number | null = null;
  let error: string | null = null;
  let lastJson = toRemoteJson(deps.getSave());
  let timerId = 0;
  let lastSyncAt = -Infinity;
  let queue: Promise<void> = Promise.resolve();
  let deleting = false;
  /** 選んでもらっている間の、サーバー側の記録。null でなければサーバーには送らない */
  let asking: { kind: ChoiceKind; remote: SaveData; savedAt: number } | null = null;

  const set = (s: SyncView['state'], err: string | null = null) => { state = s; error = err; deps.onChange(); };
  const enqueue = (job: () => Promise<void>) => { queue = queue.then(job, job); return queue; };

  /** 選んでもらう状態にして、サーバーには送らない */
  function askChoice(kind: ChoiceKind, remote: SaveData, savedAt: number): void {
    asking = { kind, remote, savedAt };
    if (timerId) { deps.timer.clear(timerId); timerId = 0; }
    lastSyncAt = deps.now();
    set('idle');
  }

  async function sync(): Promise<void> {
    if (!user || deleting) return;
    const uid = user.uid;
    set('syncing');
    try {
      const remote = await api.pull(uid);
      const local = deps.getSave();
      let merged = local;
      let savedAt = deps.getSavedAt();
      let needPush = false;
      if (remote) {
        let remoteSave: SaveData;
        try {
          remoteSave = parseSave(remote.json);
        } catch (e) {
          // サーバーの記録が読めないときは、上書きしない
          throw new Error(`サーバーの記録を読めませんでした(${message(e)})`);
        }
        const kind: ChoiceKind | null = needsChoice(local, remoteSave) ? 'differ' : needsNewStartChoice(local, remoteSave) ? 'empty' : null;
        if (deps.getAsk() && kind) {
          askChoice(kind, remoteSave, remote.savedAt);
          return;
        }
        merged = mergeSaves(local, remoteSave, savedAt, remote.savedAt, deps.now());
        savedAt = Math.max(savedAt, remote.savedAt);
        needPush = toRemoteJson(merged) !== remote.json;
      } else {
        if (deps.getAsk() && needsNewStartChoice(local, null)) {
          askChoice('empty', emptySave(), 0);
          return;
        }
        needPush = !isPristine(local);
      }
      asking = null;
      deps.setAsk(false);
      if (savedAt === 0 && !isPristine(merged)) savedAt = deps.now();
      if (toRemoteJson(merged) !== toRemoteJson(local)) {
        // 反映のための保存で「変わった」と数えないよう、先に覚える
        lastJson = toRemoteJson(merged);
        deps.applySave(merged);
      }
      deps.setSavedAt(savedAt);
      if (needPush) await api.push(uid, { json: toRemoteJson(merged), savedAt });
      lastSyncAt = deps.now();
      syncedAt = lastSyncAt;
      set('ok');
    } catch (e) {
      lastSyncAt = deps.now();
      set('error', message(e));
      schedule();
    }
  }

  function schedule(): void {
    if (timerId || !user || asking) return;
    const wait = Math.max(deps.debounceMs, lastSyncAt + deps.minIntervalMs - deps.now());
    timerId = deps.timer.set(() => { timerId = 0; void enqueue(sync); }, wait);
  }

  /** 選ばれた方だけを残す。選ばなかった方は消える */
  async function keep(which: ChoiceWhich): Promise<void> {
    if (!user || !asking) return;
    const uid = user.uid;
    if (which === 'fresh') {
      // 新しく始める(サーバーが空のときだけ)。遊びの記録を空にし、位置まわりと今日の距離・かけらを配った記録は端末のまま。空の記録は送らない
      if (asking.kind !== 'empty') return;
      const local = deps.getSave();
      const next: SaveData = { ...emptySave(), lastFix: local.lastFix, pending: local.pending, walk: local.walk, walkShards: local.walkShards, usualRoutes: local.usualRoutes };
      asking = null;
      deps.setAsk(false);
      lastJson = toRemoteJson(next);
      deps.setSavedAt(0);
      deps.applySave(next);
      lastSyncAt = deps.now();
      syncedAt = lastSyncAt;
      set('ok');
      return;
    }
    set('syncing');
    try {
      const remote = await api.pull(uid);
      const local = deps.getSave();
      if (which === 'server' && remote && asking.kind === 'differ') {
        // 位置まわりはサーバーに無いので、この端末のまま
        const next: SaveData = { ...parseSave(remote.json), lastFix: local.lastFix, pending: local.pending, walk: local.walk, walkShards: local.walkShards, usualRoutes: local.usualRoutes };
        asking = null;
        deps.setAsk(false);
        lastJson = toRemoteJson(next);
        deps.setSavedAt(remote.savedAt);
        deps.applySave(next);
      } else {
        const savedAt = deps.now();
        await api.push(uid, { json: toRemoteJson(local), savedAt });
        deps.setSavedAt(savedAt);
        asking = null;
        deps.setAsk(false);
        lastJson = toRemoteJson(local);
      }
      lastSyncAt = deps.now();
      syncedAt = lastSyncAt;
      set('ok');
    } catch (e) {
      // 選ぶ途中のまま残して、もう一度押せるようにする
      set('error', message(e));
    }
  }

  const forget = () => { asking = null; deps.setAsk(false); };

  return {
    /** 起動時に呼ぶ。前回のログインが残っていれば、すぐ合わせる */
    start(): void {
      api.onAuth((u) => {
        user = u;
        if (u) void enqueue(sync);
        else { syncedAt = null; asking = null; set('idle'); }
        deps.onChange();
      });
    },
    view(): SyncView {
      const choice = asking && { kind: asking.kind, local: deps.getSave(), localSavedAt: deps.getSavedAt(), remote: asking.remote, remoteSavedAt: asking.savedAt };
      return { user, state, syncedAt, error, choice };
    },
    choose(which: ChoiceWhich): Promise<void> {
      return enqueue(() => keep(which));
    },
    /** ログインの小窓を開く(最初の行で呼ぶこと) */
    signIn(): Promise<void> {
      deps.setAsk(true);
      return api.signIn().catch((e) => { deps.setAsk(false); throw e; });
    },
    async signOut(): Promise<void> {
      await api.signOut();
      forget();
    },
    /** サーバーの記録とアカウントを消す。端末の中の記録は残る */
    async deleteAll(): Promise<void> {
      if (!user) return;
      const uid = user.uid;
      deleting = true;
      if (timerId) { deps.timer.clear(timerId); timerId = 0; }
      try {
        await api.deleteAccount(uid);
        forget();
        user = null;
        syncedAt = null;
        set('idle');
      } catch (e) {
        set('error', message(e));
        throw e;
      } finally {
        deleting = false;
      }
    },
    /** 端末の記録を保存するたびに呼ぶ。サーバーに置く部分が変わったときだけ、少し待ってから合わせる */
    changed(opts: { keepSavedAt?: boolean } = {}): void {
      const json = toRemoteJson(deps.getSave());
      if (json === lastJson) return;
      lastJson = json;
      // ファイルの読み込みは「遊んで変わった」ではないので、保存時刻は進めない(古い記録で、サーバーの新しい記録を負かさないため)
      if (!opts.keepSavedAt) deps.setSavedAt(deps.now());
      schedule();
    },
    /** 画面を閉じるとき・戻ったとき・通信が戻ったとき。変更があれば今すぐ、なければ間が空いていれば取り直す */
    flush(): void {
      if (!user) return;
      if (timerId) { deps.timer.clear(timerId); timerId = 0; void enqueue(sync); }
    },
    refresh(): void {
      if (!user || timerId || asking) return;
      if (deps.now() - lastSyncAt >= deps.refreshMs) void enqueue(sync);
    },
    /** テスト用: 進行中の処理が終わるまで待つ */
    idle(): Promise<void> { return queue; },
  };
}

export type CloudSync = ReturnType<typeof createCloudSync>;
