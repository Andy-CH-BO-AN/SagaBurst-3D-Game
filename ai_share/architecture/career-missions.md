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
| `CommanderFourGateDefense*`（Controller／Roster／State／Deployment／Entry） | Commander V 四門守城，見下節 |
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

### Commander V 四門守城

- `CommanderFourGateDefenseState` 只接受現行守方與攻方 roster 版本（`COMMANDER_FOUR_GATE_DEFENDER_ROSTER_VERSION`、`COMMANDER_FOUR_GATE_DEFENSE_ENEMY_ROSTER_VERSION`，見 `CommanderFourGateDefenseRoster.ts`）；舊版進行中存檔依規則拒讀，不在讀檔時改寫。生涯入口對這種拒讀提供「離開任務」：只結束這場四門守城並進入城鎮，角色、軍功與其他生涯資料保留。其他讀不了的存檔仍不覆寫。現行 checkpoint 驗證精確任務名冊，戰前／戰中 Actor 與坐騎資源由四門任務保存。
- 守方：Commander V 由原生指揮名冊建立任務專用編制。奇數隊指揮城牆步兵、偶數隊指揮城門地面步兵，沿用 wall／cavalry sector 的接戰事件與玩家命令優先權。0 號中央機動隊是原生幹部與 T3 槍騎，在城鎮廣場列陣，玩家可以指揮；平民與商人不在這隊，空出的名額由同等裝備的 T3 槍騎補上。城鎮中心內另有一隊不受指揮的守軍，面對大門結成防禦龜甲陣：全體平民與商人、19 名 T4 重裝刀步兵與 10 名 T4 槍步兵；羅馬刀步兵與槍步兵都持百夫長鷹盾，維京刀步兵與槍步兵都持雙龍鐵衛盾。廣場騎兵裡的羅馬百夫長（巡邏隊長）持百夫長鷹盾，維京巡邏隊長持雙龍鐵衛盾。商人保持原本武器，平民保留 T4 槍與重盾並另持 T4 弓。自主守衛（`autonomousActorIds`，保存完整 checkpoint 與 `nativeCombatStats`，不發玩家指揮軍功）包含永久巨鷹與指揮塔、每門 20 名任務城垛弓兵（`<mission>:<gate>:curtain:archer:<n>`，T3 弓），以及這支城鎮中心守軍（平民、商人，與 `<mission>:hall:sword:<n>`／`:hall:spear:<n>`）。城垛弓兵與城鎮中心守軍不進官方小隊；城垛弓兵不進 `wallActorIds`，接牆與龜甲不會把他們調離城垛。私兵沿用原有權限；進入四門守城時，尚未上場的私兵直接生成在 HR 中心的集結點，並可直接接受攻擊、衝鋒、防禦、列陣與收隊；Follow me 不對這批已出現的私兵生效。
- 廣場騎兵與城鎮中心龜甲在生成前依廣場家具、廳內樓板與碰撞分配站位；龜甲站在廳內中央，整隊直接生成在樓板上。陣形座位沿用這個樓板高度，不會落到地基上再被擠出大門。四門模式由 TownWorld 建立獨立碰撞的拒馬段，留開城門道路、樓梯與巨鷹淨空。
- 階段：DEPLOYING 等待本城／HR／坐騎 → 保存 PREPARING 後準備 → 零秒保存 SPAWNING 才部署敵軍 → 全部就緒並保存 ATTACKING 才進攻。勝利：消滅全部目標，或有效戰鬥達時限且守方仍有人。時間、傷亡、命令、護航收據與勝利原因都在現行 checkpoint。
- 新任務一律滿編滿血進場：`freshCommanderFourGateDefenseEntry` 不帶入小鎮當下的 Player／坐騎／居民／HR 傷勢。
- 部署：`CommanderFourGateDefenseDeployment` 依真實 walk surfaces 與實體障礙選站；城門地面槍兵以錯列覆蓋門洞，近戰與遠程在後方及兩側。拒馬靠近門內，保留門扇與騎乘通行淨空。城牆弓兵優先佔 gatehouse gallery，配置避開巨鷹 pads 與進場走廊。城垛弓兵先佔外牆射線，兩側按開闊城垛長度比例散開，排除城門塔樓（含連廊）與攻城接牆點上的龜甲佔位；官方城牆隊再使用剩下的站位。
- 攻方護航：
  - `CommanderCavalryEscort`：槍騎沿車尾 formation 掩護，不成為 Crew、不改投射物防護；到達釋放距離（`COMMANDER_CAVALRY_ESCORT.releaseDistance`）或本車毀棄／停滯／無推手／全組死亡時，**原子保存** release receipt 與 Charge 後交回 Gate AI，保存失敗維持 escort。
  - `CommanderInfantryEscort`：護車步兵（ID `<mission>:<gate>:<left|right>:escort:infantry:<n>`，不是 Crew、不乘車、不改推車速度）跟在槍騎後方，不因距離城門釋放，只在本車 DOCKED／毀棄／停滯／全組死亡時保存 receipt，再經 `TownFourGateSiege.resumeExternalMovement` 入城。
  - `commanderArcherScreenTarget` 把攻方弓兵排在車前兩側、不擋車道。
  - 每門增援在左右兩車外側，與原護衛並排；命中不取消隨車推進，該車接牆、毀棄或停駛後交回入城導航，優先使用該車已開通的入口。
- 攻方預備隊（`CommanderFourGateReserve`）：每門 40 名步兵（T5 隊長、8 名 T4 突擊步兵、T3 槍兵／刀盾／弓兵，ID `<mission>:<gate>:reserve:<role>:<n>`），不參與城門消耗戰。`state.reserves` 依門保存階段 `waiting → following → charging`（只前進不回退）與抵達等待點的戰鬥時間 `arrivedAt`，且在任何士兵依新狀態行動前先保存；保存失敗維持原狀態重試。
  - `waiting`：在先鋒後方結龜甲陣，以本門攻城車的推進速度（但不慢於自身行軍速度，攻城車停住也不會卡住預備隊）走到門外 50m 的等待點後原地守住（龜甲陣中途散掉則原地即算抵達）；抵達後等滿 2 分鐘仍未轉入 `following`，或在等待（含行軍途中）時被打（有成員陣亡，或隊長附近出現同層敵人），直接轉 `charging`。
  - `following`：本門已破（城門非關閉或任一攻城橋接牆），且本門城牆守軍與地面守軍兩隊（部署 sector 的 wall／ground 名冊，不含幕牆弓兵）全數陣亡後，隊長循城鎮導航走向城鎮中心正門，其餘成員 Follow me 跟隨隊長；有成員交戰或隊長附近出現同層敵人就全隊原地應戰，安靜一段時間後再走，落後者過多時等隊伍收攏。隊長陣亡由名冊順序中下一位存活者接手（先 T4），不另存隊長 ID。
  - `charging`：隊長接近正門，或等待逾時，全隊交回 Gate AI 衝鋒（城內者不再經城門入口）。三個階段的 runtime 動作在讀檔後依保存的階段重新套用；在 `charging` 前由 `externalMovementOwns` 排除 Siege 路線與破城命令。
- 開場陣形（`OpeningBattleFormations`，只在 TownScene 提供 `formationNavigation` 時成立；不存檔，reload 後依現況重結、已散陣者不重結）：
  - 守方每門兩個城牆龜甲陣（依站位在門左右分組，塔樓 `tower` 弓兵不入陣；陣心對準該側攻城車的接牆點，即以 siege 同一套 `planTownSiegeRamps` 算出的 `deckConnection`，無法規劃時才以站位置中）與一個地面圓陣（前排在拒馬線後）；玩家接管者不入陣。城鎮中心守軍另結一個面向大門的防禦龜甲陣，玩家不能把他們調出。廣場騎兵以列隊站位防守，不進這個開場陣形。`TownFourGateSiege` 的 `beforeBreach` 在該區破城命令前處理陣形：攻城車接牆（敵軍登城）時兩個城牆陣改下 Attack，保持龜甲陣、舉盾擋箭，沿城牆走道往士兵回報的最近敵人平移，陣端貼近即停、由座位上的士兵接戰（不離開量測到的直線城牆）；城門被毀時地面圓陣只解開鎖定、不衝鋒；城牆走道上的座位（`BattleFormationSeatState.rampart`）保留城牆值勤（town／outpost rampart duty），陣中弓兵照常以弓箭射程選敵、從座位越過城垛射擊，其他座位才解除值勤；陣形中的盾牌姿勢在所有更新路徑（含準備階段的 town travel 與分層 siege step）都同步給動畫。盾牌耐久歸零後該兵視為無盾，龜甲與圓陣在同一次陣形更新把他調到仍持盾者後面，不再站前排。持弓又持盾的兵在收弓改近戰後視為盾兵，同一次更新加入前排；再拉開弓則回到弓兵排。
  - 攻方每車的護車步兵與外側增援各結一陣，以車尾線上的虛擬 leader 跟車；先鋒步兵每門一陣，以兩車推進速度朝城門前進，到門前、任一車接牆／停擺或城門非關閉即散陣 Charge。陣中成員由 `externalMovementOwns` 排除 route 搶令；散陣後依原收據／釋放流程交回 Gate AI。
  - `TownFourGateSiege` 的臨時 movement owner 排除 route／convoy 搶令；同一護車命令只刷新 formation 目標並保留受阻恢復狀態。ATTACKING checkpoint 缺任一 escort 收據即拒讀；`infantryEscort` checkpoint 嚴格驗證完整編組；已釋放者 reload 後不歸隊。
- 守方轉衝鋒（`CommanderFourGateDefenderCharge`）：守方離開陣形改為衝鋒（遠程改 Attack 原地射擊，城牆上的保留城牆值勤；塔樓弓兵不動），Siege AI 不再調度這些人；玩家接管者照玩家命令，解除接管後加入衝鋒。觸發條件只會由假變真，不另存檔，讀檔後由現況重新推出：
  - 城牆龜甲陣：該側攻城車被毀或棄置（`DESTROYED`／`ABANDONED`）。
  - 城牆兩陣與地面圓陣：該門攻方（含預備隊）剩一半以下。
  - 城鎮中心守軍：攻方全軍剩 50 人以下；整隊出陣，重裝步兵與武裝的平民、商人一起衝鋒。
  - 廣場騎兵（中央機動隊）：開戰後原本鎖定不選敵；有成員陣亡或成員附近出現同層敵人，全隊衝鋒。
- HUD：`FourGateDefenseHUD` 只在此任務存在並取代 TownScene 左上文字面板，不攔截輸入；資料只來自 `CommanderFourGateDefenseController.hudSource()` 唯讀快照，經 `FourGateDefenseHudModel` 轉成字串。每門守軍固定取部署時 `sectors[]` 的 `wallActorIds`＋`cavalryActorIds`＋該門城垛弓兵（依 Actor ID 去重，**不隨玩家調動改歸屬**），廣場騎兵、城鎮中心守軍、指揮塔弓手與巨鷹只計入總兵力；敵軍沿用 `remainingEnemies`（未生成者不算死亡）；城門「開啟」與「已攻破」分開，攻城車狀態直接讀 `MobileSiegeRampController.state`。
- 玩家命令與 Dismiss receipt 原子鏡像到 mission／Siege checkpoint；`fourGateDefense` parser 保留完整騎手與原坐騎資源（空軍不進地面 parser）。結算經 `snapshotActiveMission` 把最後一幀與軍功／Tier 5 勝場同次保存，保存成功才清場並重建 Home Town。正式任務隔離 ambient 敵軍。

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
