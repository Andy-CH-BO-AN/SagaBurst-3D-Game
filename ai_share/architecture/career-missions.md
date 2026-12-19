# 生涯：任務

範圍：各任務 controller、checkpoint、結算與返城、Commander 系列任務、Duel 與 Outpost。索引與共通規則見 [ARCHITECTURE.md](../ARCHITECTURE.md)。

編制人數、準備／戰鬥秒數、距離與 roster 版本以各任務 `src/career/*Roster.ts`／`*State.ts` 的常數為準；本檔只記擁有者、不變條件與禁止事項。

## 共通規則

- 任務保存名單、階段、必要死亡／統計與初始／結算／手動存檔點；**和平小鎮維持既有存檔節奏，生涯任務進行中預設不自動存檔（包含週期、陣亡、`pagehide` 與返回主選單），僅在首次部署完成、玩家於暫停選單按 `ESC → S` 手動存檔或任務結算時寫入存檔（任務中技能經驗亦僅於結算或按 `S` 手動存檔時寫入）**。借用居民不得被任務 cleanup 當臨時 NPC／Mount 銷毀。勝敗優先序由各 state 模組決定，Duel 與團體任務不共用玩家死亡規則。
- 部署或保存失敗一律保留原狀態供重試，不放寬檢查、不推定缺少的欄位。
- 進行中存檔只接受現行 roster／schema 版本；不相容即拒讀，不重建歷史名冊或推定勝利原因。
- `CareerMissionCheckpoint` 擁有 checkpoint clock、立即／週期／手動保存資格（`autoSave: false` 時僅 `manual` 或 `force` 會提交寫入）、profile clone 與同步提交；成功才重設 clock，失敗由 controller 下次以最新快照重試。各任務自行決定快照內容、phase guard 與首次部署／結算／手動存檔時機；force 與 manual 不改存檔格式。

## 結算與返城

- `TownMissionSettlement` 集中結果保存與返回順序，沿用 `claimCareerMission`／`clearCareerMission`：**保存成功後才清理或重建場景**，保存失敗保留現場。
- 已完成守城的正式返回會完整重建本城：`CareerMissionReturnRecovery.stageMissionReturnRebuild` 清除本城戰場 checkpoint、地面／空中指揮權與原生巨鷹舊飛行狀態；正式裝備與坐騎配發不變，新 Actor 以完整資源在正式站位建立，Patrol／Garrison 從基地重新開始。Game／main 的戰場返回與 `CareerTownEntry` 領獎恢復共用這個 owner；普通 reload、遭遇戰與未結束任務不觸發。
- 其他原地返回只恢復平民／商人與服務 NPC，以及被任務敵軍殺死的非借用居民／駐軍與其 home mount；Commander 軍隊與 Patrol／Eagle 保留原本 Return／Refit。勝敗皆在 clear 保存成功後才恢復。
- 重建回城清除 Player 的暫態 race／aerial checkpoint 與坐騎護甲戰損，保留坐騎所有權；原地返回把 Player HP 恢復為實際最大值，並在保存成功後、其他交接 callback 前補滿 live HP，避免巢狀保存寫回舊傷。
- 所有徒步回城落點以 `PlayerFootBody` 的共用腳底偏移與 `Player.standOn()` 放到已驗證表面；直接原地返城先清除飛行／墜落回放再用 scene reset。
- HR 在跨場景正式返回與守城重建時，按永久私兵名冊保存 `returnToHR` 全員整補意圖（含死亡、reserve 與未參戰者）；正式返營成員保存為未部署 reserve，下一次 Follow 才以完整配發資源出營。只有騎兵掃蕩等同場景原地返回保留 HR 戰損。
- `TownEvent` 結算要求完整居民登記，按 event ID 冪等，先保存再轉場；跳槽勝利只排除原生巨鷹騎手（依名冊身份），其餘居民目標不變；玩家死亡優先。

## 任務模組

| 任務模組 | 擁有的契約 |
| --- | --- |
| `CaptainMissionCatalog`、`CareerCommandAuthority` | Captain 分頁、獨立 Tier 4 與接受時保存的軍階授權；Commander 依正式名冊分隊，只恢復接受時保存的現行授權 |
| `TownCommandSquadController`、`CaptainPatrolCommandController` | 平時訓練場兵權與任務交接；Patrol 借用、有效擊殺目標、戰損與獨立結算 |
| `CaptainBattleLaunch`、`CaptainEagleCheckpoint` | Stage IX／Custom Battle 空戰路由、正式與 HR 分離部署、完整 battlefield save／resume；不寫 free Campaign progress |
| `BanditMissionController` | 背景營地盜匪與「斥候的悲劇」Town runtime、共用行軍及返程；已遷移的野外任務由 `Game` 擁有 |
| `CavalrySweep`、`MountedMissionMarch` | Town mounted missions 的集合點與自動行軍；Captain 只控制第一隊，Commander 授權兩隊，未接管者走原生 AI，行軍遭遇不覆寫已保存的玩家命令；temporary 友軍結算後實際走到 edge 才移除 |
| `CommanderFourGateDefense*`（Controller／Roster／State／Deployment／Entry） | Commander V 守城決戰，見下節 |
| `CareerDuelController` | Duel，見下節 |
| `CareerOutpostMission`、`CareerOutpostLaunch`、`CareerOutpostRelief` | 跨 Town／Game 的啟動與同格式重整；`CareerOutpostRoster` 共用正式 army、wave IDs、Commander 分隊、Pending 與完整 checkpoint。剛接受尚無 checkpoint 是合法首次部署，不從歷史名冊重建 |

## Captain 任務

- **Patrol Command**（`CaptainPatrolCommandController`）：只借用既有、正式編制完整的 Patrol A/B；交戰、傷亡、失馬後都可接管，但整隊返營／REFIT、其他任務或 Siege ownership 不可。原 Patrol controller 逐人 relinquish；live 接管只移交兵權，保留目標、動畫與戰鬥狀態，不生成新兵或額外敵軍。
  - 只有當前場景敵對 NPC 的有效傷害與唯一 `actor_killed` 才計軍功／目標；第三方、友軍、平民與 training 排除。達標優先勝利；Player、正式 Patrol 與已部署 HR 全滅才失敗。
  - 勝利後可直接回城（先保存 grounded return、排除舊 aerial snapshot）或保存 RETURNING 實際返營；`patrolReturnStates` 保證續讀不重複整補或發軍功。結算後不保留任務兵權。
- **Stage IX**（`CaptainBattleLaunch`）：以 `CareerCombatLaunch` 區分 Stage IX Defense 與 Eagle Custom Battle；`main`／`CareerTownEntry` 只從有效 Career active mission 重建，free battle session 不能注入 `careerEagleMissionId`。重用既有 defender capacity、wave、gate 與 timeline；進度與獎勵寫 Career Tier 4，不改 free Campaign progress。`battle` 保存 timeline／wave cursor／gate 與所有正式 NPC 的 actor checkpoint，`officialSquad` 另存命令與 contribution。
- **Captain Eagle**：重用 Custom Battle 地形、`EagleFlightController`／`EagleFlightAI` 與共用 scheduler，只生成本場臨時巨鷹騎士（不入 inventory）。Player 用自己可用的 xongkoro；HR 中原本裝備 xongkoro 的私兵才飛行，其餘在地面參戰。`CaptainEagleCheckpoint` 保存完整空中狀態。

## Commander 任務

- **Commander IV 渡河**（`CareerBridgeBattle`）：獨立 Career launch 與目標死亡判定，不用 Campaign Stage／Outpost runtime；共用 River Crossing planner 與 `Game` 的 field checkpoint／Spawn Scheduler／指揮 UI。順序固定：保存全員身分 → 部署友軍 → 初始 checkpoint 成功後玩家進場與準備 → 生成階段保存成功後才生成敵軍 → 全員保存後同步進攻。`bridgeDeployment` 保存準備剩餘時間與階段（Loading 不計時，交戰 checkpoint 不重新倒數），`bridgeBattle` 保存 actor／mount／player／命令，重載只恢復存活者。軍功與 Tier 5 勝場經 `claimCareerMission` 單次保存。
- **斬首行動**（`CommanderDecapitationDeployment`）：只規劃尚無 Player 位置的首次部署；共用 Navigation connectivity、`PersonalSquadDeployment` 淨空與 `EagleLanding` 翼展檢查，威脅範圍讀實際 NPC 射程；原生巨鷹守軍開場仍在停機坪，以地面射程與 `TOWN_EAGLE_ALERT_RADIUS` 取大計，不計起飛後的巨鷹弓交戰距離（T4 500m 會覆蓋整個北緣）。無完整合法配置時明確失敗、不放寬。`CommanderTownMissionController`／`TownScene` 沿既有 scheduler 與 Loading barrier 套用同一配置；已有 `playerPosition` 或完成部署的 checkpoint 保留原狀態。
- **Commander Last Stand**：準備完成後才由 Defense Campaign wave owner 排入攻方騎兵，騎手與坐騎同一 job 建立並立即收到命令；攻方 staging 經 `DefenseCampaignDeployment` 驗證 clearance 與導航連通。勝利按完整 stable target IDs 判定，**未生成的 ID 仍算未消滅**；重載只補尚未存在的 IDs，每個成功 job 保存 checkpoint，不重設 timeline 或重播結算。

### Commander V 守城決戰

模組與 Actor ID 沿用 `CommanderFourGate*` 名稱；任務只攻南門（`COMMANDER_FOUR_GATE_ATTACKED_GATE`），其他三門關閉、不受攻擊。

- `CommanderFourGateDefenseState` 只接受現行守方與攻方 roster 版本（`COMMANDER_FOUR_GATE_DEFENDER_ROSTER_VERSION`、`COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION`，見 `CommanderFourGateDefenseRoster.ts`）；舊版進行中存檔依規則拒讀，不在讀檔時改寫。生涯入口對這種拒讀提供「離開任務」：只結束這場守城並進入城鎮，角色、軍功與其他生涯資料保留。其他讀不了的存檔仍不覆寫。現行 checkpoint 驗證精確任務名冊，戰前／戰中 Actor 與坐騎資源由任務保存。
- 守方（`defenderSquads(gateId)`，原生居民先補 T2、再補 T3 座位，其餘為 `<mission>:south:garrison:<squad>:<n>`）：
  - 1、2 隊：城牆左／右龜甲陣，各兩個 25 人陣守在各車接牆口（刀 15＋槍 10，T4 在前排）。
  - 3 隊：城樓 10 名 T4 遊俠弓兵＋城牆弓兵；4 隊：城牆弓兵。另有 50 名不受指揮的城垛弓兵（`<mission>:south:curtain:archer:<n>`），與 3、4 隊共 140 名沿城牆兩翼散開。
  - 5、6 隊：門後拒馬龜甲陣（100 人，堵住門洞）；7 隊：門後前排遠程（羅馬標槍、維京弓）；8 隊：門後後排弓兵；7、8 隊站在距城門 50m 起的弧線上（避開城牆樓梯），預設面向城門。
  - 0 號中央機動騎兵隊（50 騎）：在城鎮中心北側（背面）集結，避開流矢。平民與商人不在這隊。
  - 城內另有 50 名不受指揮的 T3 弓兵預備隊（ID 沿用 `<mission>:north:reserve:archer:<n>`，守方名單 v9），分三組站在地面、面向南門：前 15 名在武器店與 HR 中心之間，中間 20 名在武器店與城鎮中心之間，最後 15 名在城鎮中心東側。他們射擊進入射程的敵人；攻方剩 100 人時衝鋒。
  - 城鎮中心守軍、巨鷹、指揮塔與私兵規則不變；自主守衛（`autonomousActorIds`）包含巨鷹、指揮塔、城垛弓兵、城內預備弓兵與城鎮中心守軍。
- Town 預載 `commanderFourGateHeroAssetIds` 列出的全部英雄模型（含重騎兵 T4），再排入任何任務部隊。
- 攻方 920 人（敵方名單 v9）：4 台攻城車 ×（10 名 Crew＋90 人護車龜甲陣），4 個門前龜甲陣 ×75（各 45 劍、30 矛；T5 隊長與 40 名 T4 劍兵全在第 1 塊，其餘皆 T3；`<mission>:south:vanguard:<block>:…`），190 名弓兵（`:south:archer:<n>`），重騎兵隊 30 騎（T5 隊長＋9 名 T4 重騎兵＋20 名 T3 劍騎兵 `:south:heavy-cavalry:t3:<n>`）。
- 階段：DEPLOYING 等待本城／HR／坐騎 → 保存 PREPARING 後準備 → 零秒保存 SPAWNING 才部署敵軍 → 全部就緒並保存 ATTACKING 才進攻。主機進任務的載入畫面會先建好沒有存檔的攻方身體（`prebuildAttackers`，co-op 客端不開），放在場景外：不更新、不繪製、打不到、不進快照。SPAWNING 時 `materializeEnemy` 只把同一副身體放回場景並 `relocateUnspawned` 到規劃點，H 跳過與短準備不必等建模；沒預建到的照常即時建立，預建失敗只記錄、不擋進場。勝利：消滅全部目標，或有效戰鬥達時限且守方仍有人。時間、傷亡、命令、護航收據與勝利原因都在現行 checkpoint。
- 新任務一律滿編滿血進場：`freshCommanderFourGateDefenseEntry` 不帶入小鎮當下的 Player／坐騎／居民／HR 傷勢。
- 部署：`CommanderFourGateDefenseDeployment` 依真實 walk surfaces 與實體障礙選站。攻城車以 `COMMANDER_FOUR_GATE_SIEGE_LANES`（南門左右各兩條車道，依 `spread` 偏好沿城牆分散在離門約 40m 與 90m 處，取最接近的合法位置）規劃；`townSiegeLaneMaxLateral` 是規劃與存檔解析共用的離門上限（無 `spread` 65m，有 `spread` 130m）；`FOUR_GATE_SIEGE_ESCORT_CLEARANCE.edgeReserve` 讓車隊集結點離開南方邊界的山賊營地。城牆龜甲陣佔各車接牆口最近的走道；城樓遊俠佔 gatehouse 窗口；城牆弓兵三排（後排只需較遠的射線越過城垛）避開接牆口、樓梯、城樓與牆角後平均散開。
- 攻方行為：
  - 護車龜甲陣（`CommanderInfantryEscort`，checkpoint v2）跟在本車後方，本車 DOCKED／毀棄／停滯／全組死亡時保存 receipt，再經 `TownFourGateSiege.resumeExternalMovement` 從本車接牆口入城。
  - 門前龜甲陣前排與攻城車車頭同線出發（後兩塊再往後 20m），弓兵集結在登城部隊之後（城外約 196m），重騎兵隊（門右側車道）最後（約 226m）。這兩個距離以離地圖邊界最遠的南門為準；離邊界較近的門（東、北、西）按少掉的空間往內收（`commanderFourGateRearMuster`），後排才不會落到地圖外。
  - 門前龜甲陣跟著推進最快的攻城車（不比它的推進比例更靠前；重騎兵跟進也用同一進度），走到離城門 50m、任一車接牆、城門開啟或陣形散掉即 Charge。散陣後以 `gate-infantry` 角色只攻本門：城門關閉時砍城門，不改走已接牆的坡道，也不追城牆上的守軍；城破後從城門衝進去，地面上（任何區域）的守軍優先，城牆或塔上的守軍最後才打，不會跑去爬攻城車坡道。
  - 弓兵在全軍後方集結；開戰即以 `formation` 走向各自射擊位（城外約 56–67m 四排，沿整面南牆從門左約 100m 到門右約 110m 平均分配，避開門前通道、重騎兵車道與各攻城車車道），速度略快於攻城車但不與其同步。到位或途中被打即改 Attack。射擊位由 roster 順序決定，reload 時仍在行軍（`formation`）的弓兵重新派往原射擊位。
  - 重騎兵以錐形陣在城門右側約 22m 的自己車道上、全軍後方跟進，停在城外 100m，不與門前龜甲陣共用通道。本門攻方傷亡達 40%、本門被攻破（不再是關閉狀態）或本門騎手先被打，保存一次性的 `heavyCavalryCharged`（與已衝鋒的門 `heavyCavalryChargedGates`；沒有門清單時視為全部的門）後衝鋒：以 `gate-cavalry` 角色只攻城門：城門仍關則散陣砍城門，城門已破則錐形陣下 Attack 命令衝向城鎮中心，遇敵自動衝鋒。
- 開場陣形（`OpeningBattleFormations`，不存檔；開戰前 reload 全部重結，開戰後 reload 只有城鎮中心龜甲陣在原地重結，其他維持存檔位置）：城牆龜甲陣在本車接牆時改下 Attack；本車毀棄則改到最近一台已接牆的車口。拒馬龜甲陣在城門關閉期間守住門洞。陣形中的盾牌、城牆值勤與弓兵選敵規則沿用共用陣形。
- 守方轉衝鋒（`CommanderFourGateDefenderCharge`）：觸發條件只會由假變真，不另存檔，讀檔後由現況重新推出：
  - 全部城牆守軍（含城樓遊俠與城垛弓兵）：登城攻方（Crew＋護車龜甲，400 人）傷亡 50%。
  - 門後守軍（拒馬龜甲＋弧形陣）：門前龜甲陣（300 人）傷亡 50%。
  - 中央機動騎兵：拒馬龜甲陣傷亡 50%、成員被打或附近出現敵人，或敵方重騎兵衝鋒。
  - 城鎮中心守軍：攻方全軍剩 50 人以下。
- HUD：`FourGateDefenseHUD` 不攔截輸入；資料只來自 `CommanderFourGateDefenseController.hudSource()` 唯讀快照，經 `FourGateDefenseHudModel` 轉成字串。顯示雙方總數與計時、南門耐久與狀態（「開啟」與「已攻破」分開）、四台攻城車（外左、左、右、外右，直接讀 `MobileSiegeRampController.state`），以及攻方四組（登城部隊、門前龜甲、弓兵、重騎兵）的剩餘人數：前兩組在 50% 處標出守軍衝鋒門檻並顯示是否已觸發，重騎兵顯示攻方傷亡對 40% 門檻（或城破）或已衝鋒。守方各部傷亡由命令面板顯示，HUD 不另列。未生成的敵軍不算死亡。
- 玩家命令與 Dismiss receipt 原子鏡像到 mission／Siege checkpoint；`fourGateDefense` parser 保留完整騎手與原坐騎資源（空軍不進地面 parser）。結算經 `snapshotActiveMission` 把最後一幀與軍功／Tier 5 勝場同次保存，保存成功才清場並重建 Home Town。正式任務隔離 ambient 敵軍。

### Commander V · Full Siege（四門全開守城）

獨立任務 `COMMANDER_FULL_SIEGE_ID`（`commander-full-siege`），`kind` 同為 `commander-four-gate-defense`，共用上節的 Controller／State／Deployment。單門任務的 ID、名冊版本與站位不變。

- 版面只由任務 ID 決定（`isCommanderFullSiegeMission`，定義在無依賴的 `CommanderFullSiegeId.ts`）：`createCommanderMission` 保證 ID 帶 `commander-full-siege-` 前綴；parser 拒絕模板與 ID 不一致的存檔。
- 每座門（北、南、東、西）都複製南門的攻方 920 人與守方 1–8 隊編制：攻方 3,680 人、16 台攻城車（`commanderFourGateSiegeLanes`）。守方每門兩隊、每隊 200 人：1、2 隊北門，3、4 隊南門，5、6 隊東門，7、8 隊西門（牆上與門後各一隊）。原生居民只補南門座位，所以 Town 居民的任務身分與單門相同；其餘為 `<mission>:<gate>:garrison:<gateSquad>:<n>`。
- 0 號中央騎兵 200 騎：8 名軍官、24 名 T4 重騎兵（`<mission>:reserve:rider:<n>`，和城門駐軍一樣由任務自己生成，不是城鎮居民；`commanderFourGateNativeSquadIds` 是出發前「城鎮必須已有哪些居民」的唯一判斷）、168 名 T3 長槍騎兵（和 24 名重騎兵騎同一種坐騎：羅馬裝甲馬、維京雪豹；單門守城的長槍騎兵仍騎一般馬），比例同單門；分成四隊、每隊 50 騎，站在各門旁的城牆下空地（`planFourGateWallCavalry`），出生時就騎在馬上（`spawnCommanderGarrisonBody`，馬匹在 `garrisonMounts`）。城內預備弓兵 200 名，每門 50 名，站在該門圓弧後方並面向該門；每門各 50 名城垛弓兵。
- 城鎮中心龜甲陣 100 人：原 50 人，加 35 名百夫長級劍兵（`:hall:sword:20-54`）與 15 名 T4 遊俠（`:hall:ranger:<n>`，排在盾後）。`planFourGateHallTestudo` 對 50 人以上的隊伍改試較寬的方陣；維京長屋柱列太密，最後允許方陣跨過屋柱（柱子只推開壓到的少數人，牆、門與家具仍須淨空）。
- 指令隊容量：只有全開任務的官方授權接受每隊 200 人（`MAX_COMMANDER_MISSION_SQUAD_SIZE`），其他授權與自訂戰鬥維持 50 人上限。
- 部署：西門內院有建築與巨鷹進場航道，拒馬龜甲陣在一般站位用完後才沿城牆延伸。圓弧遠程只站看得到城門口的位置（2.5 公尺以上的建築才算遮擋，拒馬不算），被擋住就往外加排；單門任務站位不變。
- 戰場控制：各門各自推進、各自計算衝鋒門檻與破門，一門的衝鋒不會帶動別門：該門登城部隊折半時該門城牆守軍衝鋒、門前龜甲折半時該門門後守軍衝鋒；敵方重騎兵依該門攻方傷亡 40%、該門城破或該門騎手被打各自衝鋒（`heavyCavalryChargedGates` 記錄已衝鋒的門）；門旁中央騎兵連依該門拒馬龜甲、該連被打或該門重騎兵衝鋒出擊；預備弓兵在該門攻方剩 100 人時衝鋒。只有城鎮中心守軍看全軍剩餘人數。HUD 顯示所有受攻城門：多門時改成扁寬版面，城門一排並列（窄螢幕 2×2），攻方四組排成兩欄。
- 玩家看到的文字：任務板說明走 `CommanderMissionCatalog` 的 briefing，士官長台詞與短目標走 `MissionBoardCopy` 的 `commander-full-siege`；指令隊名稱由 `officialCommandHudLabel` 依任務 ID 改用 `resolveCommanderFullSiegeTargetLabel`（1–8 隊為「北門城牆守軍／北門門後守軍」…），不沿用單門的南門隊名。
- 四門守城（無合作夥伴時）的遠處士兵**不每幀思考**：`NPC.takeOffscreenSiegeStep` 回傳 `null` 表示本幀只累積時間，之後一次以累積的 `dt` 更新。安全且在鏡頭外者每 0.25 秒一次；64 m 外其餘步兵依 `combat/FarThought` 每 0.15 秒一次。**該出手的那一幀必須恢復每幀計算**（放箭與揮砍不得比每幀思考時晚），出手過程、樓梯、墜落與鏡頭內移動者不累積；看不見的近戰揮動例外，只在命中窗口前一幀到窗口結束，以及收招那一幀逐幀計算（`quietSwingSeconds`）；不要拉長追擊間隔，0.3 秒會讓進城變慢；騎兵只在追擊且離目標超過 `FAR_RIDER_CLEARANCE` 時累積，跳過的幀不重複判定衝撞；鏡頭內的遠處追擊者改由 `stepTieredOuterSiege` 在兩次思考之間沿原方向前進。`NPC.update` 內新增以幀計數的等待時，須在跳過的幀一併遞減。
- 選敵 Worker（`combat/worker/`）：騎兵衝鋒與巨鷹選敵也由 `TargetSearchKernel` 先算，答案晚一幀，主執行緒須用當下位置、敵我與封鎖名單複查，不合格或沒有對象就自行搜尋；騎兵評分公式只放在 `CavalryTargetScore`，兩邊共用。追擊中被擋住的弓兵最多等 3 幀拿 Worker 的可見目標。

## Game 開場陣形

`Game` 的 `OpeningBattleFormations` 不存檔、不需玩家下令；玩家接管者（`officialPlayerOwnsActor`）不入陣，陣中成員的任務命令改對整陣下達。
- 前哨防守 I–III 與恐怖前哨（新部署、非客機）：`planOutpostGateTestudo` 把守方步戰近戰排成一個龜甲陣堵在門內（寬度不超過門洞），其他地面守軍退到陣後；弓兵仍上城牆，`deployOutpostRampartGarrison(..., { melee: false })` 不再把近戰放上城牆。破門命令照常散陣。
- 前哨救援：`MountedMissionMarchController` 的 `wedges` 讓每隊近戰騎兵以錐形陣跟在隊長身後行軍，衝鋒令改為整陣 Attack（錐形陣自行放開衝鋒）；已衝鋒的續讀不結陣。
- 騎兵清剿：友軍近戰騎兵開場分成每陣至多 30 騎的錐形陣進攻，`_issueMigratedFieldCharge` 改令整陣 Attack。
- 遭遇鐵騎／鐵騎破陣：敵方騎兵分陣結錐形陣，依 `heavyTacticalOrder` 由守位轉為整陣 Attack；任務的 Charge 對錐形陣等同 Attack（同一命令只下一次，避免召回已放開的騎兵）。

## Siege 任務 AI

- 各隊只攻自己的門，不改走別門；只有敵方致命攻擊破門才釋放該門 AI 步兵與 cavalry reserve（含同場 reload），其他門繼續守位。部署 finalizer 只在原生 formation 仍有效時沿用快取目的地。
- Commander 隊伍在玩家接管**保存成功**後才排除原生 AI。任務 combat target 覆蓋一般／快取／遠程換敵選擇，清理後恢復原生選敵。
- Roster 建立後所有死亡（含 PREPARING）永久計戰損；同場 reload 不修門，結算返回才恢復 open。不接受退休 Town War 任務或其 Siege state。

## Duel

- `CareerDuelController` 的 `duelMode` 分武裝與空手，各自獨立解鎖（空手用 `unarmedDuelHighestDefeatedTier`），不新增 preset。T5 擴充既有 Duel tier（不擴充 UnitTier），逐級勝利解鎖，不要求軍階或軍功；**單挑勝利不直接晉升**。
- 玩家用暫時限制的裝備視圖，NPC 用借用 loadout；空手 NPC 傷害固定、不套英雄倍率。有效傷害先驗證來源與 contact，違規 `illegal_attack` **先保存再判負**，優先於同次致命勝利。
- 普通 T1–T3 對手暫時同步人物 Tier／模型／Max HP，checkpoint 保存血量基準，返城還原正式身分；英雄不套用此切換。T5 對手借用唯一 Commander、Captain 裁判；騎兵 preset 由 Duel 自建臨時坐騎，不借居民或 Player 坐騎，cleanup 只釋放自己建立的坐騎，重載不復活失馬。
- 帶路角色死亡由其他存活任務角色接手；全隊死亡仍允許 Player 自行返營結算，結算歸還角色與原裝備／服務狀態。
- 場地：`TownDuelArena` 在訓練區間 forecourt 驗證障礙、站位與 navigation，**無合法位置就部署失敗，不退回城外**。`TownMissionCombat` 同幀推進 Duel 與完整 Town runtime，Duel actors 排除於 Patrol／居民 controller；受保護 rider 的坐騎也受保護。Player 離開 arena 不停計時，objective 只追蹤既有 opponent。

## 臨時戰場坐騎

- `TemporaryBattlefieldMounts` 只維護 combat-local 騎乘資格與 cleanup，**不讀寫** Career profile／inventory／購買狀態，runtime temporary 標記不進存檔。
- 只登記本次 combat 生成或騎兵死亡後釋放的坐騎，排除 owned mount 與 Town service／merchant mounts。駐軍坐騎僅在本次釋放後暫時可騎，cleanup 保留其實體並恢復 reserved；其他臨時坐騎清除。永久選擇與 HP persistence 始終指向原購入坐騎。
