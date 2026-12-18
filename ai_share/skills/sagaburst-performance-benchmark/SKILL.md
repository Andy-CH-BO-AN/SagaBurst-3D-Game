---
name: sagaburst-performance-benchmark
description: 用固定瀏覽器、warm-up、取樣窗口與 JSON 輸出，量測 SagaBurst 大型戰鬥的 Mount/NPC Update、Renderer Submit 與陰影成本，並記錄四門全開守城的整場 FPS 與破門、登城時間軸；適用效能 A/B、hotspot 歸因與戰況是否改變的比對。
---

# SagaBurst 效能量測

一般戰鬥場景使用本 skill 的既有 Playwright runner 量測；指定物種樣本見下方專節。一般畫面操作另用 [combat-browser-validation](../combat-browser-validation/SKILL.md) 的 Playwright CLI。不要以單張 HUD 或手動取樣代替效能 runner，也不為量測默默改遊戲規則、動畫品質或 AI。

## 執行環境

- 使用本機有畫面的 Google Chrome、display 與 GPU/WebGL；不以 headless、軟體渲染或 in-app browser 數據宣稱正式效能。
- macOS 預設 Chrome 路徑為 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`；其他位置以 `SAGABURST_CHROME_PATH` 指定。不靜默改用 bundled Chromium。
- 從 repo root 執行，先確認既有 Vite 位址；需要時傳 `--host=HOST:PORT`。runner 預設 `127.0.0.1:5173`，使用 DEV profiler／census hooks，不能把其結果稱為未插樁 production build 量測。
- 指定 viewport 時 Playwright 的 `deviceScaleFactor` 預設是 1，所以 1280×720 的既有報表是 DPR 1，不是 Retina 的原生 2。`--device-scale-factor=N`（預設 1，允許到 4）覆寫 context。遊戲仍套用場景上限：戰場 `Math.min(devicePixelRatio, 2)`（`BATTLE_SCENE_MAX_PIXEL_RATIO`）；城鎮與四門 `Math.min(devicePixelRatio, 1.5)`（`GAMEPLAY_SCENE_MAX_PIXEL_RATIO`）。因此 `--device-scale-factor=2` 在 H/K/L/M 得到 renderer DPR 2，在四門得到 1.5。報表的 `deviceScaleFactor` 是要求值，`renderSurface.rendererPixelRatio` 與 drawing buffer 是 renderer 實際值。比較時此欄不同會失敗；舊報表缺欄位視為 1。Chrome 的 `--force-device-scale-factor` 不會蓋過 Playwright viewport 的預設 1。
- 所有 runner（含 `tools/benchmark-hero.mjs`）都接受 `--background`：Chrome 照常有畫面並使用真實 display 與 GPU，但每次開視窗後把焦點還給原本在前面的 app（macOS；實作在 `scripts/background-focus.mjs`），量測期間使用者可以繼續用別的 app。依使用者決定，`--background` 的報表與前景跑法同樣算正式數據。四門與完整攻城每個 run 都會開新視窗，不加 `--background` 時每個 run 都會搶一次焦點。自寫 Playwright headed 腳本呼叫 `keepFocus` 時，必須把實際開啟視窗的 `context.newPage()` 也包起來（只包 `chromium.launch()` 會在 `newPage()` 跳窗時再度搶走焦點）。開 Vite dev server 一律不加 `--open false`（Vite CLI 會把 `false` 當成路徑 `/false` 在使用者 default 瀏覽器開分頁；`vite.config.ts` 預設已關閉自動開瀏覽器）。
- 所有 runner 一律以 `--mute-audio` 啟動 Chrome；自寫的診斷腳本也要加，量測不得對使用者的電腦發出遊戲聲音。
- 量測網址不帶 `?nolock`：nolock 讓 `PlayerInput` 在未鎖定時也接受滑鼠鍵盤，使用者滑過背景 Chrome 就會轉鏡頭、出手，污染量測。runner 在 context 建立後呼叫 `scripts/no-pointer-lock.mjs` 的 `installNoPointerLock(context)`（永不鎖住使用者滑鼠、隱藏 `#lock-overlay`、Worker 戰鬥提示一出現就開戰）；原本靠鎖定滑鼠的流程（Town 的 `playerEntered`、開戰）以 `page.evaluate` 在頁面設定，不按實體鍵或點畫布。
- 每次執行一個 browser process／page，run 間重新導向；baseline/candidate 使用相同硬體、瀏覽器、場景、相機、畫面尺寸與取樣設定，記錄 commit 及插樁差異。配對量測依序跑，不同時跑 Blender bake、測試／build 或其他 browser QA。JSON、截圖與臨時 builds 放 ignored `output/`。
- 多個 worktree server 共用 `node_modules` 時使用獨立 Vite `cacheDir` 與 port；確認 origin／source commit／資產一致，不能把原 checkout 的 public 目錄誤用成 candidate。

## 選場景與窗口

| Scenario | 配置 | NPC／Horse 總數 |
| --- | --- | --- |
| D | 100v100 混合騎兵，Formation | 200／201（Horse Count＝200 隻 NPC 坐騎＋玩家預設起始馬；D 非 spectator。加 `&mount=black-cat` 則為 200） |
| E | 100v100 全近戰騎兵，Scattered | 200／200 |
| F | 100v100 混合騎兵，Scattered | 200／200 |
| G | 200v200 步兵，Formation | 400／0 |
| H | 200v200 混編，Formation；每方 60 步兵、60 遠程、40 近戰騎兵、40 騎射 | 400／160 |
| I | 200v200 混合騎兵，Scattered | 400／400 |
| K | 300v300 重騎兵（羅馬鎧甲戰馬 vs 維京雪豹），Formation，雙方 Charge | 600／300（Horse Count 只計 horse registry 的鎧甲戰馬） |
| L | 300v300 六貓遊俠弓騎兵（雙方皆為 Commander VI 遊俠 ×1.5：caracal 90、serval 90、黑／白／橘貓各 30、雪豹 30），Formation，雙方 Charge | 600／0（坐騎全為貓科，不計入 Horse Count） |
| M | 300v300 雪豹遊俠弓騎兵（同 L 的遊俠、陣型與裝備；每方坐騎改為雪豹 150、黑／白／橘貓、serval、caracal 各 30），Formation，雙方 Charge | 600／0（不計入 Horse Count） |

E/F/G/H/I/K/L/M 使用 initial spectator；D–M（不含 J）均 no respawn、no camps。其他 devcombat 場景的 NPC 預設 Defend，Formation 場景兩軍不會自行接戰；K／L／M 例外，雙方一開場即 Charge，before-contact 量衝鋒接近、during-combat 量混戰。K／L／M 有 600 名角色，只在明確指定時執行（不含於 `all`），生成較久，需加 `--initial-timeout-ms=120000`。配置以 `src/battle/BattleConfig.ts` 的 `PRESET_SCENARIO_*` 與 runner 的 scenario 表為準。J 已有遊戲診斷場景，但目前此 runner 未支援，不直接傳 `--scenario=J`。

L／M 原先與 H／K 共用 `BATTLE_FRONTLINE_Z`（最前排 |z|＝125，兩軍相距 250 公尺）。遊俠騎乘衝鋒會在這段距離內、warm-up 結束前打出第一箭，before-contact 因此沒有接近窗口。`createRangerHorseArcherScenarioPlan` 現在把 L／M 整隊沿 Z 向外平移（相對站位與 x 不變，兵種、武器、AI 不變），最後排停在可玩邊界內 10 公尺（`PLAYABLE_WORLD_BOUND`＝300，最後排 |z|＝290）。最前排 |z|＝262.7，兩軍相距 525.4 公尺。H／K 與其他場景仍停在 |z|＝125。以最快坐騎（caracal 15 m/s）全程衝刺、進遊俠騎射射程後蓄力再放 `bow_t5` 的下限估算，舊距離約 3.0 秒命中（落在 warm-up 內），新距離約 6.5 秒命中（warm-up 之後、預設 20 秒觀察窗之內）。正式 FPS 仍要用本機有畫面的 Chrome 與 GPU；雲端 VM 沒有這組量測。

- 一般窗口預設 warm-up 3 秒、觀察 20 秒。1 秒 snapshot 的 median 在 before-contact 從 recorder 啟動後收集所有接戰前合格樣本，含 warm-up；`frameWindow` 與 GPU 從 warm-up 結束的 `observationStartMs` 起算。during-combat 的 snapshot 才按 observationStart 過濾。比較必須使用相同 runner 版本與實際樣本範圍，不能把 before-contact 的 snapshot median 說成純 warm-up 後 20 秒。
- **before-contact**：預設 3 runs 取 median。在第一次實際命中或死亡時停止，不等待滿 20 秒。只採 `Alive=該場景 NPC 總數`、`Dead=0` 且尚未發生實際命中的 samples。接戰以 `game.combatEvents` 的 `damage_applied`／`hit_blocked`／`actor_killed` 或死亡判定；HUD 的 Active Attack 只代表 NPC 進入 `AIState.ATTACK`（已鎖定目標），飛行中的箭也不算接戰。warm-up 是初始戰鬥狀態（Alive／Dead／Horse 已正確）之後的 3 秒，不是頁面一打開就起算。解析端保留 spawn-plan provisional 標記，但目前啟動 gate 仍要求初始 Alive/Dead 及 Horse 數正確；缺這些 HUD 的舊版會失敗，不可宣稱自動相容。歷史 provisional 報表不能等同存活數驗證。
- **版本 A/B 以 before-contact 為準**。during-combat 的戰況與鏡頭內人數每 run 不同，即使多 runs 也只能作 hotspot context，不能據此判定版本快慢或退步。
- **空窗不是樣本不夠**：`frameWindow` 是 `observationStartMs` 到最後一個尚未接戰的 1 秒 snapshot 的 `atMs`。若 `frameWindow.endMs` < `frameWindow.startMs`，這次沒有量到接近。那些 snapshot 只是 warm-up 的 HUD 更新，`frameSampleCount` 為 0，`gpuRender.reason` 會是 `no-completed-queries`。加 runs 只會再收集 warm-up，補不出接近段。不要靠加 runs 或只縮短 `--warmup-ms` 把空窗當成有效量測。
- **before-contact 最低樣本數**：`sampleCount` 是 RuntimeProfiler 的 1 秒 snapshot 數（含 warm-up）。每 run 至少 5 個，且三份以上 run 的合計至少 15 個，才可作版本比較。窗口有接近段、但單 run 仍不足 5 個時，才增加 runs，直到合計達 15，並在報告標 `low-sample`、列出每 run 的 `sampleCount`／`frameSampleCount`。合計仍不足的場景只報數值，不下 A/B 結論。baseline 與 candidate 的樣本規則必須一致。
- **L／M 曾整段空窗**：M1 Pro、有畫面的 Chrome、1280×720、一次一個 browser、K／L／M 加 `--initial-timeout-ms=120000` 的 before-contact 裡，H 約 23 個乾淨 snapshot，K 約 6 個（約 100 幀，GPU 正常），L／M 每 run 只有 3 個，而且 `frameWindow.startMs` 晚於 `endMs`（L run 1：22593 > 22405；M run 1：42926 > 42799）。那 3 個是 warm-up。新距離見上。下次先看 `sampleCount`、`frameWindow.startMs`／`endMs`、`frameSampleCount`、`gpuRender.reason`：`endMs` 應 ≥ `startMs`，`frameSampleCount` > 0；GPU 有完成查詢時 `reason` 不該再是空窗造成的 `no-completed-queries`。硬體、headed Chrome、1280×720、單一 browser 與 K／L／M 的 `--initial-timeout-ms=120000` 維持不變。
- **during-combat**：預設 1 run 作 hotspot 探索。E 開場即混戰，其餘等待第一次實際命中（或死亡）；逾時屬失敗，不能當量測值。
- 明確指定 scenario 與 phase。不要直接使用預設 `all`／before-contact 把開場即混戰的 E 混進比較。
- 保留成功／失敗狀態、sample count、Alive/Dead、Active Attack、errors 及 raw samples。缺內部 Mount profiler 的 baseline 使用 `--no-subphase`，缺值不得補成 0。

## 一般量測與比較

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/mount-benchmark.mjs --help
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/mount-benchmark.mjs --scenario=D --phase=before-contact --runs=3 --tag=baseline --out=output/local-diagnostics/d-baseline.json
# 切到待比較版本、確認同樣設定後執行：
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/mount-benchmark.mjs --scenario=D --phase=before-contact --runs=3 --tag=candidate --out=output/local-diagnostics/d-candidate.json
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/compare-benchmark.mjs --scenario=D --baseline=output/local-diagnostics/d-baseline.json --candidate=output/local-diagnostics/d-candidate.json
```

compare script 計算 median、delta 與百分比。兩份輸入的 phase、renderProbe、viewport（四門另含 faction、skipPreparation、warmup／observation 長度）不一致時直接失敗；`--allow-mismatch` 只供探索，不能作為驗收結論。硬體、瀏覽器、電源狀態與 commit 不會被檢核，執行前自行核對並記錄。比較必須同為 baseline/candidate 的配對窗口，不能把舊 PR 報表當當前 baseline。

## 指標與判讀

D–M runner 與四門 runner 都輸出以下欄位：

| 欄位 | 定義 | 用途 |
| --- | --- | --- |
| `fps`／`cpuFrameMs`／`renderSubmitMs` | 取樣窗口內的 median | 版本比較的主指標 |
| `frameIntervalP95Ms`／`frameIntervalP99Ms` | rAF frame interval 百分位 | 尾端延遲 |
| `fps1PercentLow` | 最慢 1% frame interval 的平均換算 FPS | 頓挫感；樣本少時誤差大 |
| `cpuFrameP95Ms`／`P99`、`renderSubmitP95Ms`／`P99` | 每幀 CPU 與 submit 的百分位 | 區分尖峰來自模擬或提交 |
| `gpuRenderMedianMs`／`gpuRenderP95Ms`、`gpuRender` | `EXT_disjoint_timer_query_webgl2` 量到的 GPU 時間 | CPU／GPU bound 歸因 |
| `frameSampleCount` | 參與百分位計算的幀數 | 尾端指標可信度 |

- **CPU／GPU 歸因**：先看 `gpuRender.supported` 與 `reason`。不支援、`no-completed-queries` 或大量 `disjointSamples`／`droppedSamples` 時，GPU 欄位為 null，不得補 0 或改用 Renderer Submit 代替。GPU median 明顯低於 Renderer Submit 時屬 CPU 提交成本；接近或超過幀時間時才是 GPU bound。
- **D–M 分段**：HUD 另有 NPC Grid／NPC Update／Mount／Impact／Collision／Arrow／Render Submit 等分段；新增分段的 runner 與缺分段的舊 baseline 比較時，缺值視為不可用。
- **逐幀指標的取樣窗口**（`frameWindow`）：P95／P99／1% Low、CPU／submit 百分位與 GPU 欄位都只取 warm-up 結束後的幀；before-contact 另截止於最後一個尚未命中的 1 秒 snapshot（該 snapshot 涵蓋截至當時的幀，之後的幀可能已接戰）。GPU 樣本依 render 開始時間截到同一窗口；舊 build 的 GPU probe 沒有樣本時間戳時，before-contact 的 GPU 值為 null、`reason=no-sample-timestamps`。1 秒 snapshot 的 median 欄位仍沿用上述「含 warm-up」範圍。
- K 仍可能在 warm-up 後只剩很少幀。L／M 在拉開距離前也會是 0 幀（見上方空窗）；距離拉開後不該再是空窗。0 幀時尾端欄位為 null。窗口有接近段但幀很少時，才配對兩邊同樣縮短 `--warmup-ms`，並記錄 `frameSampleCount`。不要只對空窗縮短 warm-up。不同 runner 版本的 before-contact 尾端指標不可互相比較；以 Active Attack／Arrow Count 判定接戰的舊版窗口較短，不能與命中判定版比較。
- **報告**：記錄 commit、硬體、瀏覽器、電源狀態、viewport、run 數、每 run 的 `sampleCount`／`frameSampleCount`、GPU 支援狀態及失敗 run。各 run 數值差異大時列出每 run 值，不只報 median。

## 四門總守城戰（Town Commander V）

Town 沒有 `#dev-combat-status` profiler，改用 `four-gate-benchmark.mjs`：每 run 以全新 browser context 載入 DEV `?careerQa=commander-v`，量 preparation（守軍與平民已部署、攻方未生成）與 siege（按 H 跳過準備、攻方全員生成後）兩窗；指標為 rAF callback JS CPU、`renderer.render` 耗時（Renderer Submit）、frame interval FPS、上節的尾端與 GPU 欄位、`renderer.info` draw calls／triangles，並記錄雙方存活、任務守軍、平民在大廳數與平民最大位移。攻方生成與否以 `enemiesAlive === enemiesExpected` 驗證；任何 console／page error 即標成失敗。

- `segments` 來自 DEV-only `TownDevProfiler`：`frameTotalMs`、`missionFlowMs`、`gridBuildMs`、`siegeMs`、`actorUpdateMs`、`collisionMs`、`shotsMs`、`persistMs`、`hudMs`，各含 median、P95 與 max。用來歸因 siege 窗非 render 的 CPU 成本。新版另含下方「分段補洞與 actor 子段」；舊 JSON 沒有那些鍵。
- `saves` 記錄取樣窗內每次存檔的 parse／clone／stringify／setItem 耗時與位元組（count、median、max）。判斷存檔是否造成尖峰時，比對 save 次數與 `persistMs` max。
- 守城人口不固定時（守方戰損、攻方部署進度），比較前先核對兩邊 siege 開始時的雙方存活數。

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/four-gate-benchmark.mjs --host=localhost:PORT --runs=3 --tag=baseline --out=output/local-diagnostics/four-gate-baseline.json
```

`--skip-preparation` 只量 siege 窗；配對比較兩邊須同設定。插樁不同於 devcombat profiler，數據不可與 D–M 報表直接比較。

### 四門全開：整場時間軸

`?careerQa=commander-v` 是單門守城。四門全開（`commander-full-siege`，約 6,000 人）用 `full-siege-timeline.mjs`，它會自建已接任務的存檔，依**遊戲時間**記錄每 10 秒的 FPS、雙方存活與進城人數，以及破門、攻城車靠牆、登城、進城、守軍折損的時間點。

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/full-siege-timeline.mjs --host=localhost:PORT --runs=2 --tag=baseline --out=output/local-diagnostics/siege-baseline.json
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/full-siege-timeline.mjs --compare=output/local-diagnostics/siege-baseline.json,output/local-diagnostics/siege-candidate.json
```

- **開場 FPS 不代表整場**：破門後近戰、登城與騎兵同時發生，FPS 可降到開場的一半。改善要同時報開場與 20–40 秒；熱點歸因也要在該段取樣。
- **戰況是否改變，以破門、靠牆、登城、進城的時間點為主**，雙方存活為輔，傷害與放箭數只作旁證。`--compare` 列出兩邊各場的最小–最大值；標示「不重疊」的項目要重跑或解釋，場數少時只是線索。
- 以遊戲時間對齊，不以實際秒數：`dt` 上限 0.05 秒，低於 20 FPS 時遊戲會變慢。同一場內輪流開關新舊邏輯會混入戰況推進，不能當 A/B；新舊要各跑完整場次。
- 每場約 3–4 分鐘。先各跑 1 場確認方向，要下結論再加到各 2–3 場；每場結束即寫檔，可提早停止。量測中不要改 `src/`，Vite 重新載入會中斷該場。
- **Web Worker／非同步分流須以 0–40s `TownDevProfiler` 分段驗證淨收益**：無 `SharedArrayBuffer` 時，主執行緒每幀打包大量 TypedArray 座標或因 `pending` 回退本地邏輯都可能抵銷多核心收益甚至偏移戰況（如箭矢寬階段 Worker 退步、A* `pending` 導致 40s 傷亡偏移）；若目標分段未見明確淨下降或時間軸異常，應直接放棄或 revert，不保留負效益管線。
- **撰寫 `scene.updateMatrixWorld()` 或 `FarCrowd` 診斷探針時，須掛在實戰 dirty 路徑**：探針必須先按 `KeyH` 進入 `defense.phase === 'ATTACKING' && attackersReady`（取 25–35s 混戰期），並掛在 `Lod2EquipmentBatcher.syncActors` 呼叫 `scene.updateMatrixWorld()` 之前量測；在 `PREPARING` 階段或幀末 dirty flag 已清除後量測會嚴重低估實際矩陣走訪成本。

### 分段補洞、actor 子段、人數與 renderer.info

這些欄位只在既有 profiler 開關打開時計量。四門是 `TownDevProfiler`（runner 在取樣窗呼叫 `resetProfiler` → `enableAndReset`）。戰場是 `RuntimeProfiler`（`?devcombat`）加上 `NpcSubphaseProfiler`（runner 已加 `npcsubphase=1`）。開關關閉時，計時與計數函式直接 return，不呼叫 `performance.now()`、不配置每幀陣列、不多一次 `renderer.render`、不 `gl.finish`、不改 `shadowMap.autoUpdate` 或 `renderer.info.autoReset`。

`cpuFrameMs` 是 rAF callback 的 JS 耗時，含模擬、HUD、場景收集與 `renderer.render`，不是 frame interval，也不是 GPU 時間。`frameTotalMs` 是 `TownDevProfiler` 從 `beginFrame` 到 `lod2EquipmentBatcher.renderScene` 之前。它不含場景收集、`renderer.render` 與 `scheduleSiegeOpening`。`renderSubmitMs` 仍是各次 `renderer.render` 耗時的 median（含 driver back-pressure）。untimed 用的是同一個 callback 內這些呼叫的加總。

四門 leaf（加總時用這些，不要再加 `frameTotalMs` 或 actor 子段）是 `preludeMs`、`gameplayOtherMs`、`missionFlowMs`、`gridBuildMs`、`siegeMs`、`actorUpdateMs`、`collisionMs`、`shotsMs`、`persistMs`、`presentationMs`、`hudMs`、`sceneGatherMs`、`afterRenderMs`。`segments.untimedMs` = `cpuFrame − 該幀 renderer.render 加總 − leaf 加總`。`accounting` 記錄對齊的幀數，以及 `cpuFrameMs` / `frameTotalMs` 各蓋住哪一段。

`actorUpdateMs` 的子段重用 `NpcSubphaseProfiler` 的 bucket，不另做一套計時。對應是：

| JSON 子段 | 既有 bucket | 不含 |
| --- | --- | --- |
| `actorAiDecisionMs` | `combatLogic` | 目標搜尋 |
| `actorTargetSearchMs` | `targetAI` | |
| `actorMovementMs` | `gridQuery` + `separation` + `obstacleAvoid` + `moveFace` + `footPhysics` + `mountPhysics` + `mountObstacleCollision` | |
| `actorAnimationMs` | `humanoidAnim` + `mountHorseAnimation` | |
| `actorLodVisualMs` | `mountRiderEquipment` + `mountSaddleTransform` + `mountRiderTransform` | 人物 mesh LOD |
| `actorOtherMs` | `max(0, actorUpdateMs − 以上五段)` | 父段，下面五段再分割它 |

`actorOtherMs` 的子段加總等於該父段，而且不是 leaf，不能再加進 `cpuFrame`。欄位說明見 [references/four-gate-profiler-fields.md](references/four-gate-profiler-fields.md)。

| JSON 子段 | 實測範圍 | 父段 |
| --- | --- | --- |
| `actorDeadUpdateMs` | 既有 `deadUpdate` bucket（`NPC._updateExclusiveMode` 的 DEAD：死亡淡出、死亡動畫、respawn）。不另計一次 | `actorOtherMs` |
| `actorTownTravelMs` | profiler 打開時、actorUpdate 計時跨度裡的 `updateTownTravel`，已扣掉它內部呼叫的 `updateTownPeace` | `actorOtherMs` |
| `actorTownPeaceMs` | 同一跨度裡的 `updateTownPeace`，含 travel 結尾那次 | `actorOtherMs` |
| `actorOuterSkipMs` | 四門判斷為真的外環跳過：`canSkipHeldStationaryFrame` + `stepHeldStationaryFrame`，以及 `canTierOuterSiegeStep` + `stepTieredOuterSiege` | `actorOtherMs` |
| `actorOtherRemainderMs` | `max(0, actorOtherMs − 以上四段)`。下面五段再分割它 | `actorOtherMs` |
| `actorOuterSkipRejectMs` | 有評估但沒走進去的 `canSkipHeldStationaryFrame` / `canTierOuterSiegeStep` | `actorOtherRemainderMs` |
| `actorRuntimeUpdateMs` | profiler 打開時，四門主迴圈與 `updateRuntimeActor` 的 `actor.update` 牆鐘時間，扣掉同一段內 collector 已記入的 subphase（含 `deadUpdate`，不含外層 `mountUpdate`）。也就是 `actor.update` 裡沒有任何 actor 子段擁有的時間 | `actorOtherRemainderMs` |
| `actorLoopPrepMs` | 四門主迴圈每個 actor 的準備：`updateCivilianOrder`、距離、frustum、population 記錄、grid 選擇、`peersFor`、`actorObstacles`（扣掉 `gridQuery`） | `actorOtherRemainderMs` |
| `actorArmTierMs` | `armOuterSiegeTier` 區塊，含其敵方 grid 查詢 | `actorOtherRemainderMs` |
| `actorOtherRemainderRestMs` | 餘段減去上面四段。含 `updateOwnedActor` / `updateEagleDuty` 分派本身、迴圈開銷與 probe 自身成本 | `actorOtherRemainderMs` |

`actorRuntimeUpdateMs` 再依 `NPC.update` 的實際函式分割，每段同樣扣掉該段內 collector 已記入的時間，加總回到它自己：

| JSON 子段 | 實測範圍 | 父段 |
| --- | --- | --- |
| `actorRuntimeExclusiveMs` | `_updateExclusiveMode` | `actorRuntimeUpdateMs` |
| `actorRuntimeEquipmentMs` | `rebuildShield`、`setEquipment`、`setEquipmentState`、`poseLanceReady` | `actorRuntimeUpdateMs` |
| `actorRuntimeTargetMs` | `_findTarget`、任務視線，以及 else 分支的 `_getTarget` / 城牆掃描 | `actorRuntimeUpdateMs` |
| `actorRuntimeFormationMs` | `_updateFormationMovement`（編隊移動與其中的尋路） | `actorRuntimeUpdateMs` |
| `actorRuntimeStateMs` | 弓／標槍回收，以及 `_updateIdleState` / `_updateAlertState` / `_updateChaseState` / `_updateAttackState`。追擊尋路與命中回呼在這段裡 | `actorRuntimeUpdateMs` |
| `actorRuntimePhysicsMs` | `finishControlledFrame` + `_syncToMount`，或 `_updateFootPhysics` | `actorRuntimeUpdateMs` |
| `actorRuntimeRemainderMs` | 這次 `actor.update` 裡還沒被上面六段蓋到的部分，含前導、遭遇牽繩、follow 接觸、`_updateIdleLocomotion` 與補上的 `animator.update` | `actorRuntimeUpdateMs` |

`actorRuntimeStateMs` 依該次實際走的分支再分割，加總等於它：`actorStateRecoveryMs`（弓／標槍收招）、`actorStateIdleMs`、`actorStateAlertMs`、`actorStateChaseMs`、`actorStateAttackMs`（分支以進入時的 `state` 判定）。`actorChaseNavMs` 是 `_updateChaseState` 裡的 `_resolveChaseNavigation`（含分層／地面尋路），只是 chase 的內含明細，不再加一次。`actorHitCallbackMs`／`actorFireCallbackMs`（主迴圈近戰命中與 `fireNpc` 回呼）、`actorAttackSiegeNavMs`（attack 內的攻城障礙重新尋路）、`actorAttackSightMs`（attack 內遠程視線／`_findRangedTrajectoryBlocker`）、`actorSwitchMeleeMs`（任何 `_switchToMelee`）同樣只是明細，不加回父段。attack 另有四段明細（同樣扣掉 collector 已記時間、不加回父段）：`actorAttackPreMs`（進入到轉向前，含攻城重新尋路與視線檢查）、`actorAttackRangedPostMs`（遠程動畫後的弓弦外觀與放箭）、`actorAttackMeleeHitMs`（近戰揮砍軌跡與命中處理）、`actorAttackObstacleDamageMs`（其中砍城門／拒馬的 `damageObstacle`）。

`spikes` 是該窗 `actorOtherRemainderMs` 最高的 5 幀，含上述子段與 `counts`。console 另印對齊的 rAF `cpuFrameMs` / `renderMs`。舊 JSON 沒有 `spikes` 與這些新鍵；compare 對缺鍵的 delta 仍是 null。

`mountUpdate` 是上述 mount 子段的外層，不能再加一次。人物 `THREE.LOD.update`（`EquipmentVisualLODController.followHumanoid`）發生在 `renderer.render` 裡，沒有獨立 subphase，所以不在 `actorLodVisualMs`。四門前六段是該幀每個有 collector 的 `actor.update` 的實測加總。戰場 `rows[].npcSubphases` 是既有 8 幀 cohort 的全體估計（`cohortEstimate: true`），不是 `npcUpdateMs` 的餘數分割；外環跳過數只存在於四門。`Game._loop` 的 `updateTownTravel` 屬於戰場 `npcUpdateMs`，不寫進這五段。`updatePeaceResidents` 在 actor 跨度之前，留在 `missionFlowMs`。等待敵軍的 `updateTownPeace` 在 actor 跨度之後。`updateRuntimeActor` 傳入的 collector 仍是 null，所以它的 `actor.update` 整段記在 `actorRuntimeUpdateMs`；四門主迴圈的 `actor.update` 只有 collector 沒蓋到的部分記在這裡。判斷為假的外環檢查記在 `actorOuterSkipRejectMs`。

`sceneGatherMs` 只包 `TownScene.collectLiveSceneNpcs` 與 `Lod2EquipmentBatcher.syncActors`（`renderScene` 在 `renderer.render` 之前的 callback）。不含 mixer、HUD（HUD 是 `hudMs`）或人物 mesh LOD。子段同樣非 leaf，加總等於父段：

| JSON 子段 | 實測範圍 | 父段 |
| --- | --- | --- |
| `sceneGatherNpcListMs` | `collectLiveSceneNpcs` | `sceneGatherMs` |
| `sceneGatherMatrixWorldMs` | `syncActors` 開頭的 `scene.updateMatrixWorld` / `camera.updateMatrixWorld` | `sceneGatherMs` |
| `sceneGatherLodInstanceMs` | actor 迴圈：可見性、`enableBatchLayer`、`syncInitialCameraLOD`、LOD2 instance matrix、`collectLod1`，以及 LOD2 pool 的 count / `needsUpdate` | `sceneGatherMs` |
| `sceneGatherLod1FlushMs` | `flushLod1`（非投射池的 `isInCameraFrustum` 與 LOD1 instance matrix） | `sceneGatherMs` |
| `sceneGatherRemainderMs` | pool reset、cull frustum 建立、`matrixWorldAutoUpdate` 切換，以及補齊父段的空隙 | `sceneGatherMs` |

人數在四門是 `counts`（min / median / max），在戰場是 `rows[].counts`，都用迴圈裡已經算好的距離與 frustum，不改判定：

- `npcTotal`：該幀 actor 更新名單（戰場是做了既有 frustum 測試的 NPC）。
- `inCamera` / `outOfCamera`：既有球體測試，半徑 6（`TownScene.isPointInFrustum` 與 `Game._loop` 的 `_frustumSphere`）。
- `engaged` / `notEngaged`：未死亡，且 `currentState === ATTACK` 或 `hasLiveCombatTarget`。死亡算未交戰。
- `outerRingSkip` = `heldStationarySkip` + `tieredOuterSkip`：只計數走進 `canSkipHeldStationaryFrame` → `stepHeldStationaryFrame` 或 `canTierOuterSiegeStep` → `stepTieredOuterSiege` 的呼叫；`tieredOuterSkip` 另含鏡頭外累積時間、當幀不更新的士兵（`takeOffscreenSiegeStep` 回傳 null，含護車隊）。條件與這兩個函式本體不改。戰場沒有這條路徑，JSON 不含這三鍵。
- `lod0` / `lod1` / `lod2`：既有 `currentLod`。
- `animEveryFrame` / `animFar12Hz` / `animVeryFar6Hz` / `animOffFrustum2Hz` / `animVisualSleep`：`humanoidPoseInterval(distance, inFrustum)` 的既有回傳值。鍵名沿用舊頻率以便比較舊 JSON；目前 `animFar12Hz` 對應 8 Hz、`animVeryFar6Hz` 對應 4 Hz（坐騎遠距 10 Hz）。DEV 網址 `farPoseScale=0.6667` 可還原舊節奏、`hiddenMatrixSkip=0` 可還原隱藏子樹矩陣更新，搭配 `four-gate-benchmark.mjs --query=` 做配對 A/B。坐騎 mixer 的 `mountAnimationInterval` 是另一套門檻，不計入這裡。

`render`（四門與 `rows[].render`）在 profiler 打開時讀 `renderer.info`，不改 `autoReset`。Three 先跑 `shadowMap.render`，再在 `autoReset === true` 時 `info.reset()`，然後才畫 main pass，所以函式返回後 `info.render` 只剩 main pass。陰影 draw 是在 `shadowMap.render` 裡取的前後差。`mainCalls` / `mainTriangles` / `mainLines` / `mainPoints` 是 main pass。`programs` 是已編譯 program cache 的長度，不是本幀切換次數；`programSwitches` 固定 `null`，因為不包 `WebGLState.setProgram`。`geometries` / `textures` 是 `info.memory`。`shadowCpuMs` 是 `shadowMap.render` 的 CPU 時間。`shadowCastingLights` 是 enabled 呼叫收到的 light 陣列長度。`shadowMapRenders` 是 enabled 的 `shadowMap.render` 次數，不是 cascade viewport 數。viewport 級的 pass 數在 Three 閉包裡，沒有便宜的讀法，因此不記。`skinnedMeshes` 是 `{total, visible, sampledAt: 'after-window'}`，在取樣窗複製完之後才 traverse，不進每幀成本。

新欄位不要拿去和舊 JSON 做 A/B。`compare-benchmark.mjs` 對缺欄位仍可跑：舊的數字鍵照舊比較，新 segment 在缺值時 delta 為 null。

M1 Pro、有畫面的 Chrome、1280×720、`--device-scale-factor=1`（腳本預設 headed，viewport 寫死 1280×720）時，之後這樣量。四門 siege：

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/four-gate-benchmark.mjs --host=127.0.0.1:5173 --runs=3 --skip-preparation --device-scale-factor=1 --tag=siege --out=output/local-diagnostics/four-gate-siege.json
```

家裡用本機 Chrome 重跑時不要加 `rtk proxy`，直接用 plain `node`（Vite 在 `127.0.0.1:5173`）：

```sh
node ai_share/skills/sagaburst-performance-benchmark/scripts/four-gate-benchmark.mjs --host=127.0.0.1:5173 --runs=3 --skip-preparation --device-scale-factor=1 --tag=siege --out=output/local-diagnostics/four-gate-siege.json
```

場景 K、before-contact（runner 自己加 `npcsubphase=1`；600 人要加長初始等待）：

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/mount-benchmark.mjs --scenario=K --phase=before-contact --runs=3 --host=127.0.0.1:5173 --initial-timeout-ms=120000 --device-scale-factor=1 --tag=k-before --out=output/local-diagnostics/k-before.json
```

## 指定物種的動態坐騎樣本

黑貓／柯基等少量混合物種動畫驗收，若既有 scenario 無法覆蓋，可在 ignored `output/` 建任務 fixture，依目前正式 API 配置坐騎與路線；保留真正的 Game／NPC／Mount update、LOD、shadow 及騎士連結，不用只有裸模 mixer 的 viewer 推論遊戲成本。物種、數量、tier 與持續移動門檻依任務決定，這種樣本不代替大型戰鬥 benchmark。

- 保存 baseline／candidate 的 commit、資產 hash、場景種子、相機、品質設定及插樁方法。確認人口／死亡／物種分布、實際移動數、騎士連結與有限數值在取樣期間符合條件；違反條件的 run 標成失敗並保留原始紀錄，不能只刪掉違例 samples 再宣稱通過。
- 明確 reset warm-up 後的計數器；低頻 profiler snapshot 以 generation 或更新時間去重，輪詢次數不是獨立樣本數。記錄實際取樣窗口和 raw samples。
- 用同一 fixture 依序量測配對版本，依多次 run 的結果比較；維持相機固定並記錄自然 LOD 分布。報告每幀 CPU 的絕對增量及 FPS，避免把很小耗時的百分比變化稱為重大退步或收益。

## Renderer 成本歸因

`mount-benchmark.mjs` 支援 `--render-probe=normal|no-shadow|half-resolution|simple-material`，對應 DEV 的 `perfNoShadow`／`perfHalfResolution`／`perfSimpleMaterial`。先各跑 1 次 F 的 during-combat，1280×720、3 秒 warm-up、20 秒取樣；再針對明顯方向追加驗證。

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/mount-benchmark.mjs --scenario=F --phase=during-combat --runs=1 --render-probe=normal --out=output/local-diagnostics/f-normal.json
# 依序換 probe 與 out 檔名後，比較已完成的四份報表：
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/compare-benchmark.mjs --scenario=F --normal=output/local-diagnostics/f-normal.json --no-shadow=output/local-diagnostics/f-no-shadow.json --half-resolution=output/local-diagnostics/f-half-resolution.json --simple-material=output/local-diagnostics/f-simple-material.json
```

## 固定場景陰影診斷

`fixed-scene-shadow-benchmark.mjs` 在戰鬥開始後預設展開 4 秒，freeze 遊戲狀態但保留 render，再測 Shadow ON → OFF → ON。每窗穩定 1 秒、量測 4 秒，計時窗外取 main/shadow census。

目前 runner 隨後還執行 shadow-map resolution sequence，預設 `2048,1024,512,256,2048`；`--resolution-only` 可只測此序列。`--shadow-map-size` 與 `--shadow-map-sizes` 擇一，不能同時傳。

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/fixed-scene-shadow-benchmark.mjs --help
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/fixed-scene-shadow-benchmark.mjs --scenario=F --out=output/local-diagnostics/f-shadow.json
```

驗證 Alive/Dead、Arrow、Horse、camera、非 shadow submissions／triangles 在同場景切換前後不變，並檢查返回原設定時的 drift。這是成本歸因，不等同一般動態戰鬥 FPS。

## 凍結場景 LOD A/B

只在特定距離生效的 render 改動（例如 LOD1 裝備批次化），接戰前鏡頭內常沒有對應 LOD 的角色，before-contact A/B 只能證明沒有退步。此時用 `frozen-lod-ab-benchmark.mjs` 在同一凍結狀態取證：第一次實際命中後展開 `--settle-ms`、freeze 模擬，`--force-lod=N` 以 DEV `__forceHumanoidLod(N)` 暫改人物 `THREE.LOD` 距離門檻，讓所有繪製中的人物經正式 LOD 更新路徑選到該 level；再依序 `__perfToggle(name)` OFF→ON→OFF→ON，每窗取 RuntimeProfiler、GPU timer、Main／Shadow census、CPU profile 與截圖，最後 `__forceHumanoidLod(null)` 恢復並核對 Alive/Dead、相機、位置與 LOD 分布回到強制前。

```sh
rtk proxy node ai_share/skills/sagaburst-performance-benchmark/scripts/frozen-lod-ab-benchmark.mjs --host=localhost:PORT --scenario=k --settle-ms=2000 --force-lod=1 --toggle=lod1EquipmentBatch --out=output/local-diagnostics/k-lod1-ab.json
```

- 鏡頭外角色受 off-frustum 視覺休眠隱藏 `characterVisualGroup`，任何 LOD 下都不繪製，不計入強制數。
- 兩個 OFF 窗（或兩個 ON 窗）之間的差異就是噪聲基準；截圖逐像素比較 OFF 與 ON，草地 shader 擺動與 HUD 數字的差異不算畫面改變。
- 強制 LOD 是成本歸因，不等於自然距離分布下的動態 FPS。

## 結果與工具驗證

- `?devcombat=a–k` 不再畫每名 NPC 的 `CombatTrajectoryDebugger` 線（只有 `devcombat=all` 會畫）；與更早版本的報表比較 Draw Calls／Renderer Submit 時，視為插樁差異。
- `Renderer Submit` 是 `renderer.render()` 的 CPU 側耗時，可含 driver／GPU back-pressure，不是純 GPU 時間。預設 `renderer.info` 通常只含 main pass；mesh 數不等於 submissions。
- 動態戰況若 Alive/Dead 或 LOD 分布不同，只能作 hotspot context，不能據此宣稱 FPS 因果收益。舊版缺 profiler／hook 時明確報告限制或 profiling-only checkpoint。
- 修改 runner 後做 `node --check`、離線解析／比較案例及受影響的本機 browser smoke check（看到開戰並開始取樣就停掉，不等跑完出報告；選會接戰的場景，例如預設 `k`，`a` 遲遲不接戰）；遊戲程式變更才依 AGENTS 跑相關測試與 build。純文件修正不啟動長時間 benchmark。
