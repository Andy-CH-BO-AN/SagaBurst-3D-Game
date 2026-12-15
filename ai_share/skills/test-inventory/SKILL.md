---
name: test-inventory
description: 盤點並精簡 SagaBurst 的 logic 測試：找出常數表、policy 清單、歷史格式遷移、畫面／聲音呈現、陣形排版幾何與重複 failure mode 等低價值案例，安全刪除並清理失效 helper、lint baseline 與文件引用，處理刪除後的 100ms 冷啟動轉移，最後以 PR 送出。使用者說「盤點測試」「精簡／減少 testcase」「測試太多」「case 數快到上限」「把測試降到 N 以下」，或 CI 因案例數逼近 600 或刪測試後超過 100ms 而失敗時使用；單純新增一兩個測試不需要。
---

# 測試盤點與精簡

規則正本是 [tests/AGENTS.md](../../../tests/AGENTS.md)：硬門檻、「不新增」清單、刪除與防規避、lint 等級都以它為準，本 skill 只補流程、工具與踩過的坑。開始前先讀它。

目的不是把數字壓到最低，而是讓留下的每個案例都能在**錯誤行為下失敗**。刪除後保護變弱的地方要說出來，不要讓數字好看但風險消失在 PR 裡。

## 1. 基線

1. `git fetch origin dev`，從最新 `dev` 開分支（命名依 [git-change-conventions](../git-change-conventions/SKILL.md)，通常是 `test/…`）。`dev` 受保護，只能經 PR 合併。
2. 記錄現況：

   ```bash
   mkdir -p output/inventory
   npx vitest run --reporter=json --outputFile=output/inventory/before.json
   node ai_share/skills/test-inventory/scripts/list-cases.cjs output/inventory/before.json > output/inventory/before.txt
   npm test   # 以 runner 的 "Full budget: N/600" 為準；它把 tests/tooling 的 Node 案例也算進去
   ```

3. 若上次盤點留有 JSON，可比對出「新增或改名」的案例優先看：兩次盤點之間長回來的，大多又是同幾類。

## 2. 分類

先看標題，再看本體的 `expect`（`grep -n "it('<title>" -A20 <file> | grep expect`）。不要只憑標題下結論。

**優先刪除**（對應 `tests/AGENTS.md`「不新增」清單）：

| 類型 | 辨識特徵 |
| --- | --- |
| 常數表、目錄 | `expect(lookup('bow', false)).toBe(100)`；倍率、價格、獎勵、倒數秒數、名單人數直接等於字面值 |
| Policy 清單 | 「只有 X 開放」「已淘汰項目不在目錄」「某軍階不能買 Y」，且不是授權或存檔的拒絕路徑 |
| 歷史格式轉換 | migrate／adapt／convert 舊存檔；只留「拒讀並保留原 bytes」 |
| 畫面與聲音 | 陰影、LOD、蒙皮座位、render bounds、clip 軌道、倒地朝向、落地姿勢、鏡頭、聲像、提示音、HUD 文字 |
| 陣形與部署幾何 | 列數、楔形 1-3-5、環數、寬度上限、轉向角速度、出發距離、站位清單 |
| 同流程變體 | 每個 faction／tier／mounted／勝負對稱各一個；只有走不同 production 分支才多留 |
| 同交易重跑 | 「保存失敗→重試只結算一次」在多個 suite 各跑一次；由交易 owner 保護一次 |
| 內部實作 | cache 上限、索引重建細節、私有排序；已有等價案例保護正確性時 |

**一定保留**：存檔往返與拒讀、寫入失敗與重試、結算不重發、ownership／指揮權、載入 timeout／abort／dispose、有效命中與死亡、導航可達性、必要容量邊界，以及近期修過的 regression（`git log` 看檔案最近的 fix）。

**宣稱「重複」前，讀兩個案例的斷言確認覆蓋同一件事。** 曾把「Charge 解散龜甲陣」誤認為被「各指令解散陣形」涵蓋，實際後者驗的是圓陣。

## 3. 刪除與清理

1. 把決定寫成清單（`tests/x.test.ts :: <標題或唯一前綴>`，`#` 開頭為註解），一次套用：

   ```bash
   node ai_share/skills/test-inventory/scripts/delete-cases.cjs output/inventory/delete.txt
   ```

   找不到唯一匹配會列出並以非 0 結束。`it.each` 用模板標題（含 `%s`）整組刪；只刪其中一列時手改陣列。清單以標題為鍵，base 前進後可直接重套。

2. 清掉空 suite 與失效 helper／imports：

   ```bash
   FILES=$(git diff --name-only --diff-filter=M -- tests | grep '\.ts$')
   node ai_share/skills/test-inventory/scripts/remove-empty-describes.cjs $FILES
   node ai_share/skills/test-inventory/scripts/fix-unused.cjs $FILES
   ```

   `NO TESTS LEFT` 的檔案用 `git rm` 刪除（Vitest 不接受空 suite）。`fix-unused` 會刪宣告而不只 import：看 diff，確認只動到 import 與模組／describe 層級的 helper，沒有刪到保留案例內有副作用的語句。

3. 刪檔後同步三處，否則 CI 會紅：
   - `grep -rn '<檔名>' ai_share tests/AGENTS.md`：文件引用（`lint-doc-links` 會讓 `web` 失敗）。
   - `eslint.config.mjs` 的 `PROTOTYPE_HARNESS_BASELINE`：用量降低或檔案消失時下修或移除該列；`lint:test` 會以 stale baseline error 提示。
   - 被刪的若是純畫面 owner 的最後一個測試，把模組加入 `PRESENTATION_ONLY_MODULES`，防止同類測試再長回來。

## 4. 驗證

```bash
npm run typecheck:test
npm run lint:test
node .github/scripts/lint-doc-links.cjs
npm test
```

**刪除會轉移冷啟動成本。** 同檔或同 worker 第一個呼叫者付 lazy layout／JIT（例如首次 `townRoster()` 約 60ms、首次四城門 controller 約 35ms）。刪掉前面的案例後，下一個案例可能從 40ms 變 90ms。每次刪除後看受影響檔案的最慢 leaf；CI 約為本地 1.5–2 倍且浮動大，本地超過 50ms 就要處理：

- 縮小 fixture：只取需要的 spec（`townAuthoredRoster()` 配明確 station，而不是完整 `townRoster()`）；與 phase 無關的檢核改用較小的 `PREPARING` 存檔。
- 刪除與保留案例同 failure mode 的昂貴重複案例。
- 若被刪的是近期 regression 而且正好承擔初始化，考慮還原它。
- 不重排順序、不移進 `beforeAll`、不調 timeout，這些只是把成本藏起來。

## 5. 送 PR

- Commit 訊息與 PR 內文**不放 AI session 連結**（`Claude-Session:` 之類），公開 repo 的 `session-links` 檢查會擋，而且只能靠改寫 commit 修正。
- base 前進導致大量衝突時，不手動逐檔合併：從新 base 開分支，重套刪除清單（標題改名的另外處理），再驗證一次。
- PR 內文記錄：前後數量（Vitest＋Node）、依類型列出刪除的案例、刻意保留的行為、保護變弱的地方、本地驗證結果；以最新 head 的 CI `logic / gate` 為最終依據，貼上 run 連結、最慢 leaf 與 Top 10。
- CI 有 case 超過 100ms 時，先在 base 的 CI log 找同一案例的耗時，判斷是本 PR 轉移的成本還是 runner 浮動；是前者就照第 4 節處理，不重跑碰運氣。
