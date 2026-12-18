---
name: worker-battle-prototype
description: 開發與驗證 SagaBurst「戰鬥在 Web Worker 模擬、頁面只負責畫面」的單機原型：架構接線、已知卡點、輕量驗證流程與問題歸因。修改或除錯 Worker 原型、替它補功能，或判斷 Worker 與單機行為差異時使用；純 FPS 量測改用 sagaburst-performance-benchmark。
---

# Worker 戰鬥原型

進度、量測結果與後續順序以 [issue #730](https://github.com/Andy-CH-BO-AN/SagaBurst-3D-Game/issues/730) 為準，本檔只記做法與卡點。合作模式的正式契約見 [coop.md](../../architecture/coop.md)。

## 架構

- Worker 是合作模式主機（座位 0），頁面是客機（座位 1）。兩邊各提供一個 `window.sagaburstCoop` 橋接，把連線換成 `postMessage`；`CoopSession`、`CoopHostMission`、`CoopGuestMission` 照用。
- Worker 放假的 DOM 與不實際繪製的 WebGL，直接跑現有 `TownScene`。原型腳本放 ignored `output/`，新環境可能沒有，需要依本節重建。
- 補功能時在同一條 `coopSession()` 加訊息種類。**規則留在 Worker 的原控制器，介面留在頁面**：Worker 混戰一輪超過 100 ms，選單放進去會延遲。
- 新功能預設關閉，由原型明確開啟，不改變一般單機與區網合作。

## 先選最小的驗證場景

| 要確認的事 | 場景 |
| --- | --- |
| 指令、介面、訊息有沒有通 | 和平城鎮，一隊即可 |
| 守城專屬規則、比分板、開戰鍵 | 南門守城戰 |
| FPS、記憶體、停頓、戰況是否改變 | 四門全開，並遵守[效能量測 skill](../sagaburst-performance-benchmark/SKILL.md) |

- 小改動不開四門全開，也不為功能檢查等長時間戰鬥。純移除圖示之類的改動，靠型別檢查與測試即可。
- 單機與 Worker **依序跑**。同時跑會互搶 CPU，載入時間會被拉長好幾倍。
- **功能驗證預設用 headless 模式、獨立 session，且一律加 `--mute-audio`**，不在使用者桌面跳前景視窗搶焦點，也不開在使用者的 default Chrome（比照 [combat-browser-validation](../combat-browser-validation/SKILL.md)）；只有量 FPS 效能或使用者要求親眼看畫面時才用 headed Chrome，且 headed 腳本須加上 `--background` 並以 `keepFocus` 包住會實際開啟視窗的 `context.newPage()`（只包 `chromium.launch()` 會在 `newPage()` 彈窗時再度搶走焦點）。

## 卡點

### 環境與載入

- **改檔後重開 dev server。** Vite 會替改過的模組加 `?t=`，同一模組可能載入兩份，靜態設定只寫到其中一份。症狀：`HumanoidAssetRegistry.undrawn` 沒生效、出現 `not preloaded`、頁面人數比主機少。先重開再查程式。開 Vite 用 `npx vite --port 5199 --strictPort --host 127.0.0.1`（**不要加 `--open false`**，Vite CLI 會把 `false` 當成路徑 `/false` 用系統預設瀏覽器開啟分頁；`vite.config.ts` 預設已關閉自動開啟瀏覽器）。
- **Worker 載入人物之前先設 `HumanoidAssetRegistry.undrawn = true`**，否則會多建不需要的骨架與外觀。Worker 也不必載入壓縮貼圖。
- **頁面不要自己再建守軍。** 建場景用的那份存檔要拿掉 `activeMission`，士兵由 Worker 送來；Worker 用的存檔保留任務。
- **拿掉任務後，凡是看 `activeMission` 決定的場景設定，頁面都要另外補。** 例如四門守城的城牆接駁口（`TownWorld` 的 `siegeDockPassages`）：頁面沒建，攻城塔搭牆後城垛仍畫在橋頭，看起來像敵兵被擋住。建場景的選擇集中在 `TownScenePlan.resolveTownScenePlan`，頁面從 Worker session（`townMissionKind`、`townWorldFaction`、`missionId`）補；新的場景選擇加進這份 plan，`tests/town/TownScenePlan.test.ts` 會比對兩頁建出的結果，只影響模擬的欄位才放進 `fourGateNavigation` 這類不比對的欄位。會被打壞的東西要同時接上同步，否則頁面上會留著 Worker 已經打壞的障礙：四門拒馬就是這樣，頁面照同一順序建出，以 `barricade:<index>` 經合作的 `structures` HP 同步打壞；少了它，Worker 模式的四門門口看不到拒馬。
- **頁面要先預載敵我英雄模型。** 少了會出現 `could not mirror actor … not preloaded for …`，士兵直接缺席。
- **啟動資料的 ID 要一致。** 客機收到不同 ID 的 `launch` 會重載頁面，Worker 也會跟著消失。

### 訊息

- **晚接上的一端會漏掉只送一次的資料。** 平時只送差異時，接收端接上後要主動要一份完整資料。症狀：Worker 顯示已送出，頁面名單一直是空的。
- **先顯示再等確認，一定要能被更正。** Worker 的狀態若沒有變，就不會產生差異，錯的畫面會一直留著。每次下令後重送完整狀態；已知不會改變的情況不要先猜。
- **屍體也要照 Worker 的位置走。** 主機的屍體在攻城塔或走道被毀後會落地（`CorpseSupportWatch`），頁面鏡像若在死後就不再讀位置，屍體和掉落的武器會留在半空。
- **鏡像士兵的資料可能是舊的。** 小隊編號等在建立後才改的欄位，要以 Worker 回報更新。
- **死亡或開啟面板時仍要推進 `commandRelay.update()`。** `TownScene.updatePlayerCommands`（遇 `player.dead || spectator`）與 `updateGameplay`（遇 `panel`）會提早 return，若把 `commandRelay.update()` 放在其後，讀檔已結算或戰敗後的 `sync`／`save`／`returnToTown` 會卡死。

### 玩家

- 跟隨與兵陣領隊讀的是 Worker 自己的 `player`。這名玩家與士兵同一輪模擬：頁面只送按鍵、視角與換裝（`playerControls`），Worker 回傳該步的位置與狀態（`playerStep`），頁面用自己的 `Player.update` 播放。
- 頁面玩家設 `simulatedElsewhere`，本機不扣血、不判定命中。Worker 的玩家就是正式玩家，會被選為目標也會受傷。不送出主機分身。
- 存檔、結算與返城由 Worker 用自己的玩家組裝。頁面不再把血量或技能送回去，讀檔也不再把傷勢回填到座位 1 的 proxy。

### 自動操作

- 遊戲只在滑鼠鎖定時收按鍵，自動化瀏覽器常鎖不住。測試網址加 `?nolock`，不鎖滑鼠也收按鍵。只看到選單沒反應，不代表功能壞了。
- 列陣子選單的項目數會隨兵種改變，「解除陣型」是最後一項，不要固定按 3。沒有真的離開列陣模式時，後續按鍵會被吃掉。
- 每步同時印出 Worker 士兵的實際命令與頁面顯示的命令；只看畫面提示不足以證明命令有送到。

## 判斷是不是改壞了

1. 先用同一場景、同一隊跑單機對照，再懷疑 Worker。
2. 檢查狀態、目標與位置，不只看距離。例如跟隨的站位依全軍編號排成兩列長隊，後面的隊伍停在玩家後方數十公尺是正常的。
3. 停頓要有對照才下結論。曾把卡頓歸因於記憶體不足，實際是士兵換武器時整個重建；用同場輪流開關單一項目，並記錄停頓當下在做什麼。
4. 先確認腳本本身沒錯：參數位置、變數遮蔽、模組重複載入都曾造成假失敗。

## 收尾

- 關閉自己開的瀏覽器與 dev server，不動使用者原本開著的。
- 跑 `rtk npm run build` 與受影響測試；若頁面或 Worker 的契約改變，更新 `coop.md`。
- 回報分開寫：實測過的場景、沒測的場景、尚未進入遊戲的部分。結果數字更新到 #730，不寫進本檔。
