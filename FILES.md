# フォルダとファイルの説明

トリップガチャのプロジェクトフォルダに何が入っているかの一覧。2026-12-08 時点(枝 `feature/ios-app`、版 0.16.0)。

## まずここだけ読む

ファイルは多いが、**アプリを理解するのに読むのは `src/` だけ**でよい。ほかは「確かめる」「材料を作る」「配る」ためのもの。

| 知りたいこと | 見る場所 |
|---|---|
| アプリがどう動くか | `src/main.ts`(まとめ役) |
| 画面の中身と見た目 | `src/ui/screens.ts` と `src/style.css` |
| 数値を変えたい(範囲・待ち時間・確率) | `src/config.ts` |
| ガチャの抽選 | `src/gacha.ts` |
| 記録の保存 | `src/store.ts` |
| iPhoneに入れる本体 | `ipa/` の、版の番号が一番大きいもの |

動かすためのコマンド:

| コマンド | すること |
|---|---|
| `npm run dev` | パソコンで画面を出して試す |
| `npm test` | 自動テストを動かす |
| `npm run build` | 配る形に組み立てる |

ふだん**開かなくてよい**もの: `node_modules/`・`dist/`・`old/`・`.firebase/`・`package-lock.json`・`ios/`・`mockups/`。

## フォルダの図

点線の枠は手元だけにあるフォルダ(GitHub には入っていない)。

```mermaid
flowchart LR
  root["トリップガチャ/"]
  root --> src["src/<br/>アプリ本体"]
  src --> ui["ui/<br/>画面・地図・演出"]
  src --> dev["dev/<br/>開発中だけの道具"]
  root --> tests["tests/<br/>自動テスト"]
  root --> scripts["scripts/<br/>データや絵を作る道具"]
  root --> data["data/<br/>元データ"]
  data --> source["source/<br/>OpenStreetMap から取ったもの"]
  root --> public["public/<br/>そのまま配るもの"]
  public --> art["art/<br/>カードの絵"]
  public --> map["map/<br/>地図のデータ"]
  public --> route["route/<br/>道すじのデータ"]
  public --> icons["icons/<br/>アイコン"]
  root --> docs["docs/<br/>カードの名前・絵の指示書"]
  root --> ios["ios/<br/>iPhoneアプリ版"]
  root --> fb["firebase-site/<br/>ログイン用の案内ページ"]
  root --> gh[".github/workflows/<br/>自動で動く手順"]
  root --> mockups["mockups/<br/>見た目の見本"]
  root --> claude[".claude/<br/>Claude Code の設定"]
  root --> ipadir["ipa/<br/>iPhoneアプリ版の本体"]
  root --> old["old/<br/>古いプログラムの控え"]
  root --> nm["node_modules/<br/>部品"]
  root --> dist["dist/<br/>組み立てた結果"]

  classDef local stroke-dasharray: 5 5
  class ipadir,old,nm,dist local
```

## ファイルができる流れ

元データや絵が、どの道具を通ってアプリになり、どこへ届くかの図。矢印の横は使う道具。

```mermaid
flowchart TD
  osm["OpenStreetMap"] -->|"scripts/fetch-*.mjs"| source["data/source/"]
  source -->|"build-spots.mjs"| spots["data/spots.json<br/>駅・バス停"]
  source -->|"build-map-data.mjs"| map["public/map/<br/>地図"]
  source -->|"build-route-data.mjs"| route["public/route/<br/>道すじ"]
  cards["卒業制作フォルダの<br/>カードの絵"] -->|"copy-art.mjs"| art["public/art/<br/>カードの絵"]
  items["src/items.ts<br/>カードの名前"] -->|"export-*.mjs"| docs["docs/<br/>名前の一覧・指示書"]

  srcdir["src/<br/>アプリ本体"] --> build["npm run build<br/>組み立て"]
  spots --> build
  map --> build
  route --> build
  art --> build
  build --> dist["dist/<br/>組み立てた結果"]

  dist -->|"deploy.yml<br/>main に送ったとき"| pages["GitHub Pages と<br/>Cloudflare Pages<br/>(PWA版)"]
  dist -->|"build-ios.yml<br/>feature/ios-app に送ったとき"| ipa["IPA<br/>(iPhoneアプリ版)"]
  ipa -->|"ipa/ に版つきの名前で置き<br/>Sideloadly で入れる"| iphone["iPhone"]
```

## src/ アプリ本体

### 中心

| ファイル | 説明 |
|---|---|
| `main.ts` | アプリ全体のまとめ役。位置を受け取り、記録を読み書きし、画面を切り替える |
| `config.ts` | 遊びながら調整する数値(範囲200m・待ち時間20分・確率・GPSの間隔など)。ここだけ直せば全体に効く |
| `store.ts` | 記録(持っているカード・かけら・回す権利など)の形と、読み書き・書き出しの処理 |
| `style.css` | 画面の見た目(色・書体・形) |

### 遊びの仕組み

| ファイル | 説明 |
|---|---|
| `geofence.ts` | 駅・バス停の200m以内に入ったか出たかの判定と、2点の距離の計算 |
| `walk.ts` | その日の移動距離の計算。GPSの揺れで止まっていても増えないように、位置をならして足す |
| `walk-shards.ts` | 1日に長く移動したときに配るかけら |
| `gacha.ts` | ガチャの確率と抽選。駅は移動距離で珍しいカードが出やすくなる |
| `items.ts` | カードの名前と絵のファイル名を、番号から決まった形で作る(同じ場所では毎回同じカード) |
| `route.ts` | 閉じている間に通った道すじの推測(歩き・バス・電車)と、通過した駅・バス停の判定 |
| `diary.ts` | 日記(日ごとの回した場所) |
| `progress.ts` | 路線の達成率と市の開拓率 |
| `friend.ts` | 友達のQR(会って画面を見せ合う機能) |

### ログインと記録の保存

| ファイル | 説明 |
|---|---|
| `cloud.ts` | Google ログインと Firebase への接続 |
| `cloud-sync.ts` | いつサーバーと合わせるか、どちらの記録を残すかを聞く流れ |
| `cloud-merge.ts` | 端末の記録とサーバーの記録の合わせ方 |

### 端末ごとの違い

| ファイル | 説明 |
|---|---|
| `location.ts` | ブラウザでの位置の取り方。速さに合わせて15秒ごと・5秒ごと・測り続けるを切り替える |
| `export-file.ts` | 書き出しの方法を選ぶ(パソコンはダウンロード、スマホのブラウザは共有画面) |
| `native-location.ts` | iPhoneアプリ版での位置の受け取り(閉じている間も受け取れる) |
| `native-storage.ts` | iPhoneアプリ版での記録の置き場所(Preferences)。初回に前の置き場所から写す |
| `native-export.ts` | iPhoneアプリ版での書き出し(一時ファイルにして共有画面へ) |
| `native-auth.ts` | iPhoneアプリ版での Google ログイン |

### 画面の部品と開発用

| ファイル | 説明 |
|---|---|
| `ui/screens.ts` | ホーム・結果・図鑑・地図・設定・注意事項などの画面の中身 |
| `ui/card.ts` | カード1枚の見た目 |
| `ui/map.ts` | 地図画面(市の形・道路・駅・バス停・範囲の輪) |
| `ui/fx.ts` | 起動のスタンプや回すときのカプセルの演出 |
| `ui/roll.ts` | 距離の数字を桁ごとに回すときの計算 |
| `ui/icons.ts` | 線画のアイコン |
| `ui/html.ts` | 画面に文字を入れるときの小さな道具 |
| `dev/sim.ts` | 開発中だけ使う位置シミュレーター(アドレスに `?sim`)。公開版には入らない |
| `dev/all-cards.ts` | 開発中だけ使う「全部集めた」記録(アドレスに `?all`)。公開版には入らない |

## 一番上の階層

「公開」の列は、GitHub のリポジトリに入っている(人から見える)かどうか。「いいえ」は手元だけにあるもの。

| 名前 | 公開 | 説明 |
|---|---|---|
| `index.html` | はい | アプリの入り口のページ。中身は `src/main.ts` が組み立てる |
| `package.json` | はい | アプリの名前・版・使う部品の一覧と、`npm run ◯◯` で動かせるコマンドの一覧 |
| `package-lock.json` | はい | 部品の正確な版を固定する記録。手で直さない |
| `tsconfig.json` | はい | TypeScript(プログラムの言語)の設定 |
| `vite.config.ts` | はい | Vite(開発用の画面表示と公開用の組み立て)の設定。電波がなくても動くようにする設定もここ |
| `capacitor.config.json` | はい | iPhoneアプリ版の設定(アプリの名前・ID、どのフォルダを中身にするか) |
| `firebase.json` | はい | Firebase に何を送るかの設定 |
| `firestore.rules` | はい | サーバーの記録を誰が読み書きできるかの決まり |
| `GoogleService-Info.plist` | いいえ | iPhoneアプリ版の Google ログインの設定ファイル |
| `.gitignore` | はい | GitHub に送らないファイルの一覧 |
| `FILES.md` | はい | このファイル |

## フォルダ

| フォルダ | 公開 | 説明 |
|---|---|---|
| `src/` | はい | アプリ本体のプログラム |
| `tests/` | はい | 自動テスト(`npm test`) |
| `scripts/` | はい | データや絵を作るための道具 |
| `data/` | はい | 駅・バス停・地図・路線の元データ |
| `public/` | はい | そのまま配る絵・アイコン・地図・道のデータ |
| `docs/` | 一部 | カードの名前の一覧と、絵を作るときの指示書 |
| `ios/` | はい | iPhoneアプリ版を作るためのXcodeのプロジェクト |
| `firebase-site/` | はい | Firebase に置く案内ページと、個人情報の扱いの説明 |
| `.github/workflows/` | はい | GitHub で自動で動く手順(公開・iPhoneアプリの組み立て) |
| `mockups/` | 一部 | 見た目を決めるために作った見本 |
| `.claude/` | 一部 | Claude Code の設定と、その作業用フォルダ |
| `ipa/` | いいえ | iPhoneアプリ版の本体(版ごと) |
| `old/` | いいえ | TypeScript に移す前の古いプログラムの控え |
| `.firebase/` | いいえ | Firebase の道具が作る控え |
| `node_modules/` | いいえ | 部品の置き場所。`npm install` で入れ直せる |
| `dist/` | いいえ | 公開用に組み立てた結果。`npm run build` で作り直せる |

## tests/ 自動テスト

`npm test` でまとめて動く。ファイル名は、確かめる相手の `src/` のファイル名に合わせてある(例: `gacha.test.ts` は `gacha.ts` を確かめる)。

名前が合わないのは次の2つ。`pass.test.ts` は閉じている間の通過で回す権利が付くかを確かめる。`helpers.ts` はテスト用の道具(決まった順に出る乱数など)。

## scripts/ データや絵を作る道具

ふだんアプリを動かすときには使わない。元データを取り直したり、絵を入れ替えたりするときだけ動かす。

| ファイル | コマンド | 説明 |
|---|---|---|
| `build-spots.mjs` | `node scripts/build-spots.mjs` | 停留所の一覧を整理して `data/spots.json` を作る(同じ名前の近いバス停を1つにまとめる) |
| `copy-art.mjs` | `npm run art` | 卒業制作フォルダのカードの絵を英字の名前で `public/art/` にコピーし、小さくする |
| `export-card-names.mjs` | `npm run names:check` | カードの名前の一覧を `docs/` に書き出す。`--check` で名前が変わっていないか確かめる |
| `export-art-prompts.mjs` | `node scripts/export-art-prompts.mjs` | 絵を作るときの指示書を `docs/` に書き出す |
| `fetch-roads.mjs` | `npm run map:roads` | OpenStreetMap から道路を取る(通信する) |
| `fetch-neighbors.mjs` | `node scripts/fetch-neighbors.mjs` | OpenStreetMap から日野・町田・多摩の形と駅を取る(通信する) |
| `fetch-transit.mjs` | `npm run route:fetch` | OpenStreetMap からバス路線と電車の路線を取る(通信する) |
| `neighbor-map.mjs` | — | 周りの市を地図に描くための下ごしらえ。下の2つから使われる |
| `build-map-data.mjs` | `npm run map:data` | アプリの地図画面のデータ(`public/map/`)を作る |
| `build-map.mjs` | `npm run map` | 八王子の簡略地図の見本(`mockups/map-v1-retro.html`)を作る |
| `build-route-data.mjs` | `npm run route:data` | 道すじの推測に使うデータ(`public/route/`)を作る |
| `route-accuracy.mjs` | `npm run route:check` | 道すじの推測がどれくらい当たるかを測る(約10分かかる) |

## data/ 元データ

| ファイル | 説明 |
|---|---|
| `spots.json` | アプリが使う駅・バス停の一覧(`build-spots.mjs` が作る) |
| `source/SOURCE.md` | 元データの出典とライセンス(OpenStreetMap、ODbL) |
| `source/hachioji_stops.csv` | 八王子の駅・バス停の元の一覧 |
| `source/hachioji_boundary.json` | 八王子市の形 |
| `source/hachioji_roads.json` | 八王子市の主な道路 |
| `source/hachioji_roads_all.json` | 八王子市のすべての道路(住宅街の道・歩道も) |
| `source/neighbors.json` | 日野・町田・多摩の形と駅 |
| `source/neighbors_roads.json` | 3市の主な道路 |
| `source/neighbors_roads_all.json` | 3市のすべての道路 |
| `source/bus_routes.json` | バス路線 |
| `source/rail_routes.json` | 電車の路線(停車駅の順) |

## public/ そのまま配るもの

| フォルダ | 説明 |
|---|---|
| `art/special/` | 駅カードの絵(45枚) |
| `art/bus/` | バス停カードの絵(120枚) |
| `art/secret/` | 公開しないカードの絵 |
| `icons/` | ホーム画面のアイコン |
| `map/` | 地図画面のデータ。`base.json` は最初に読む市の形と主な道路、`detail.json` は拡大したときに読む細い道 |
| `route/` | 道すじの推測のデータ。`roads.json` は道のつながり、`transit.json` はバス路線と電車の駅のつながり |

## docs/ 資料

| ファイル | 公開 | 説明 |
|---|---|---|
| `card-names.md` | はい | 駅カードとバス停カードの名前の一覧(確定版。手で直さない) |
| `illustration-prompts.md` | はい | 八王子の駅カードとバス停カードの絵を作るときの指示書 |
| `illustration-prompts-neighbors.md` | はい | 日野・町田・多摩の駅カードの絵の指示書 |
| `illustration-prompts-bus-new.md` | いいえ | バス停カードの絵の指示書(まだ記録に入れていない) |
| `*-secret.md` | いいえ | 公開しない資料(`.gitignore` で外している) |

## ios/ iPhoneアプリ版

Capacitor(Webのアプリを iPhoneアプリに包む道具)が作ったXcodeのプロジェクト。ふだん手で直すのは次の1つくらい。

| ファイル | 説明 |
|---|---|
| `App/App/Info.plist` | アプリの設定。位置情報の許可を求めるときの文や、閉じている間も位置を受け取る設定 |

`App/App/public/` には組み立てたアプリの中身が写される(GitHub の組み立てで作り直されるので、手で直さない)。

## .github/workflows/ 自動で動く手順

| ファイル | いつ動くか | 説明 |
|---|---|---|
| `deploy.yml` | main に送ったとき | テスト → 組み立て → GitHub Pages と Cloudflare Pages に公開 |
| `build-ios.yml` | 枝 `feature/ios-app` に送ったとき | テスト → iPhoneアプリ版(IPA)を組み立てる。署名はしないので、Sideloadly で署名して入れる |

## mockups/ 見本

画面や地図の見た目を決めるときに作った試し。アプリ本体からは使っていない。

| ファイル | 説明 |
|---|---|
| `ui-v1.html`・`ui-v2-c-colors.html`・`ui-v3-retro.html` | 画面の見た目の案。今の見た目は `ui-v3-retro.html`(レトロ × 手作り感) |
| `rarity-tint.html` | 珍しさごとのカードの色味の試し |
| `map-v1-retro*.html`・`.png` | 八王子の簡略地図の見本 |
| `img/` | 見本で使う絵 |
| `試作/` | 地図の描き方の試し(路線・バスの範囲・周りの市など)。手元だけにある |

## .claude/ Claude Code の設定

| ファイル | 公開 | 説明 |
|---|---|---|
| `launch.json` | はい | Claude Code から開発用サーバーを立てる設定 |
| `settings.local.json` | いいえ | この手元だけの Claude Code の許可設定 |
| `worktrees/` | いいえ | Claude Code が別の枝で作業するときのフォルダ |
