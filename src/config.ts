import type { Rarity } from './items.ts';

// 遊びながら調整する数値。ここだけ直せば全体に効く
export const CONFIG = {
  /** この距離以内に入ったら回せる */
  enterRadiusM: 200,
  /** この距離より外に出たら一覧から消える。入る距離と分けて、境目でちらつかないようにする */
  exitRadiusM: 250,
  /** 測位の精度(誤差の半径)がこれより悪い測定は使わない */
  accuracyLimitM: 100,
  /** 止まっている・歩いているとき(gpsMediumKmh 未満)に位置を取りに行く間隔。GPSを休ませて電池を持たせる */
  gpsSlowIntervalMs: 15_000,
  /** 自転車ほどの速さ(gpsMediumKmh 以上 gpsFastKmh 未満)のときに位置を取りに行く間隔 */
  gpsMediumIntervalMs: 5_000,
  gpsMediumKmh: 10,
  /** この時速以上(電車・バス)は測り続ける。範囲の端をかすめても取りこぼさないように */
  gpsFastKmh: 40,
  /** 測り続けている間は、この時速未満が gpsLeaveFastAfterMs 続いてから取りに行く方式に戻す */
  gpsLeaveFastKmh: 30,
  gpsLeaveFastAfterMs: 20_000,
  /** 同じ駅を次に回せるまでの時間 */
  cooldownMs: 20 * 60 * 1000,
  /** この距離ごとに、ノーマルの確率をスーパーレアへ移す(駅だけ。バス停は移動距離で変わらない) */
  bonusStepM: 1000,
  /** 1段階で移す確率(万分率。100 = 1%) */
  bonusPerStepBp: 100,
  /** 移す確率の上限(万分率。1500 = 15%。15km で到達) */
  bonusMaxBp: 1500,
  /** 起点からこれ未満の移動は数えない。2点の誤差の和のほうが大きければ、そちらを使う(止まっている間のGPSの揺れを除く) */
  minMoveM: 15,
  /** 位置をならすとき、1秒ごとの測位で新しい測位を混ぜる割合。小さいほど揺れに強いが、表示の追いつきが遅れる。間隔が長いほど多く混ぜる */
  smoothingWeight: 0.2,
  /** 混ぜる割合の上限。15秒ごとの測位でも、止まっている間の揺れを抑えるため */
  smoothingWeightMax: 0.5,
  /** 前の測位からこれ以上空いたら(画面を消していたなど)、ならさず新しい位置をそのまま使う */
  smoothingResetAfterMs: 60_000,
  /** 駅ガチャの確率(万分率) */
  stationOddsBp: { NORMAL: 6000, RARE: 3000, SUPER_RARE: 1000 } satisfies Record<Rarity, number>,
  /** バス停ガチャの確率(万分率)。出たレア度の中から、共通のカードを1枚選ぶ */
  busOddsBp: { NORMAL: 7000, RARE: 2500, SUPER_RARE: 500 } satisfies Record<Rarity, number>,
  /** 持っているカードが出たときのかけら */
  shardsFor: { NORMAL: 1, RARE: 3, SUPER_RARE: 10 } satisfies Record<Rarity, number>,
  /** 裏カードが出る確率(百万分率。100 = 0.01%)。バス停で回したときだけ。移動距離では変わらない */
  secretBasePpm: 100,
  /** かけら1個ごとに足す確率(百万分率。1 = 0.0001%) */
  secretPerShardPpm: 1,
  /** 裏カードの確率の上限(百万分率。2000 = 0.2%。かけら1900個で到達) */
  secretMaxPpm: 2000,
  /** 行ったことのある駅のガチャを、かけらで1回回すときに使う数 */
  shardSpinCost: 300,
  /** 路線・市の駅を全部まわったときに、駅1つにつきもらえるかけら */
  completeShardsPerStation: 10,
  /** 1日の移動距離がこれ(km)を超えた分から、かけらをもらえる(確率が頭打ちになる15kmと同じ) */
  walkShardFreeKm: 15,
  /** 数える1日の移動距離の上限(km)。乗り物で大量に稼げないように */
  walkShardMaxKm: 50,
  /** 超えた1kmごとにもらえるかけら */
  walkShardsPerKm: 2,

  // ---- 閉じている間の通過(前に開いていた最後の位置と、開き直した位置の間の道すじを推測する) ----
  /** 前の位置からこれ以上たち、passMinMoveM 以上離れて開き直したら推測する(開いたまま歩いている間は15秒ごとに位置が来るので動かない) */
  passMinGapMs: 2 * 60 * 1000,
  passMinMoveM: 300,
  /** 測ってからこれより時間がたった位置は、区間の端に使わない(開き直した直後に届く、閉じる前の位置) */
  passFreshMs: 60 * 1000,
  /** 道すじから、この距離以内の駅・バス停を通過にする */
  passNearM: 200,
  /** 候補ごとにかかる最短の時間の目安。バス・電車は待ち時間を足し、乗り場までは歩き */
  passWalkKmh: 4,
  passBusKmh: 15,
  passBusWaitMs: 10 * 60 * 1000,
  passTrainKmh: 40,
  passTrainWaitMs: 10 * 60 * 1000,
  /** これより速くは移動できない、という上限(走る・快速電車も入るように速めに)。かかった時間がこれで足りない候補は使えない */
  passWalkMaxKmh: 8,
  passBusMaxKmh: 40,
  passTrainMaxKmh: 90,
  passBikeKmh: 15,
  passBikeMaxKmh: 25,
  passCarKmh: 25,
  passCarMaxKmh: 50,
  /** 電車どうしの乗り換え1回にかかる時間 */
  passTransferMs: 10 * 60 * 1000,
  /** 直線でこれ以上の移動は、経路を選ぶ画面を出す。これより近ければ聞かずに決める */
  passAskMinM: 5000,
  /** 選ぶ画面に並べる経路の数 */
  passOptionMax: 5,
  /** 出発地・到着地がこの距離以内の駅は「駅にいる」とみなす。その駅から電車で行くほうが早い所へ、バスで行く経路は出さない */
  passAtStationM: 800,
  /** バスの乗る所から降りる所までの道のりが、その直線距離の何倍(+500m)を超えるときは、その乗り方を候補にしない(走る向きを区別しないので、路線を大きく回らないと着けない所を除く) */
  passBusDetour: 2.5,
  /** 近い移動を聞かずに決めるとき、歩き以外の候補は時間の近さにこの分だけ不利に数える(近い所は歩くことが多いため) */
  passAutoPenaltyMs: 5 * 60 * 1000,
  /** 聞かずに決める候補の1位と2位の差がこれ未満で、通る場所が違うときは聞く(数分の違いで結果が変わるため) */
  passCloseCallMs: 5 * 60 * 1000,
  /** いつもの道: 近くの駅・バス停とみなす距離(m)、聞かずに決めるのに要る点数(選び直した答え1・そのまま決めた答え0.5)、覚える組の数の上限、自動で決めた何回ごとに聞き直すか */
  usualNearM: 500,
  usualMinCount: 3,
  usualMax: 30,
  usualRecheckEvery: 5,
  /** 選べる候補が2つ以上でも、通過する場所がこの割合以上同じなら、同じ経路とみなす */
  passSameRatio: 0.8,
  /** かかった時間が「(ふつうの時間 − passFitSlackMs) ÷ passFitFactor」から「ふつうの時間 × passFitFactor + passFitSlackMs」までなら、その候補に合う */
  passFitFactor: 1.5,
  passFitSlackMs: 10 * 60 * 1000,
  /** 出発地・到着地から道までがこれより遠ければ、その道は使えない */
  passSnapM: 300,
  /** バス路線が出発地・到着地のこの距離以内を通れば、その路線に乗れたとみなす */
  passBusLineM: 400,
  /** 出発地・到着地からこの距離以内の駅に歩いて行けるとみなす(電車の候補) */
  passStationWalkM: 1500,
  /** 道すじが出ないときは、バス停の回す権利を直線距離1kmあたりこの回数、1区間で passCountMax 回まで */
  /** 道の推測: 最短の道のほかに、道ごとの長さの感じ方を ±passSampleSpread の幅で変えて passSampleCount 本探し、passSampleShare 以上の割合の道が通る駅・バス停を通過にする(測定は Knowledge の route-infer-alternatives-no-gain) */
  passSampleCount: 12,
  passSampleSpread: 0.3,
  passSampleShare: 0.3,
  passCountPerKm: 4,
  passCountMax: 10,

  // ---- ログインとサーバーへの保存 ----
  /** 記録が変わってから、サーバーと合わせるまでの待ち */
  cloudDebounceMs: 10_000,
  /** 続けて合わせる間隔の下限(範囲内にいる間は記録が毎回変わるので、書き込みを減らす) */
  cloudMinIntervalMs: 2 * 60 * 1000,
  /** アプリに戻ったとき、前に合わせてからこれ以上たっていれば取り直す */
  cloudRefreshMs: 30_000,
};

export const RARITIES: Rarity[] = ['NORMAL', 'RARE', 'SUPER_RARE'];
export const RARITY_LABEL: Record<Rarity, string> = { NORMAL: 'ノーマル', RARE: 'レア', SUPER_RARE: 'スーパーレア' };
