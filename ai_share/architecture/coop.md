# 區網合作（LAN Co-op）

範圍：主機權威鏡像、任務交接、客機角色／服務／軍功，以及各場景的合作行為。索引與共通規則見 [ARCHITECTURE.md](../ARCHITECTURE.md)。

## 核心原則

- **主機權威**：世界（任務、城鎮、競技場）只由主機模擬、判定勝負、寫戰況 checkpoint 與結算。客機只呈現快照、操作自己的 Player，並把自己的命中送給主機。
- **客機存檔隔離**：客機絕不寫入主機的世界狀態；寫回客機自己存檔的只有角色資料、技能，以及主機送來、帶收據的獎勵。每份獎勵都以主機 id 作收據，**只套用一次**。
- **傀儡不屬任務名冊**：客機在主機端是 `Faction.PLAYER` 的傀儡 NPC（`coopPuppet`），客機私兵也標記 `coopRemoteCommand`；兩者都不進任務 roster、checkpoint 或主機指揮（Game 只取 `_isMissionRosterActor`，否則嚴格名冊 parser 會拒收整份存檔）。

## 連線與交接

- `electron/coop-hub.cjs` 是只轉送訊息的中繼：一 host（座位 0）與最多 3 個 guest（座位 1–3），滿員以 4001、版本（`v`，`COOP_HUB_VERSION`）不符以 4002 拒絕。每個 frame 開頭一個 route byte（文字為座位數字或 `*`，binary 為座位或 0xff）：host 送出時指定目標座位或全體客機；客機只能送給主機；hub 轉送前改寫成發送者座位，hub 通知以 `h` 開頭。客機以 `key` 重連時，若原座位仍空就拿回原座位。桌面版主程序同時記住自己的座位與在線座位（`CoopLinkState.seat`／`peers`），頁面重載後 `CoopSession.init` 沿用；任何來自某座位的訊息也視為該座位在線。桌面版由主程序在 `coop-net.cjs` 持有 `ws`，經 `preload.cjs` 的 `window.sagaburstCoop` IPC 提供給頁面，所以整頁重載不斷線；網頁版直接連 WebSocket：`npm run dev` 時大廳的「建立房間」先 POST `/__sagaburst/coop-hub`，由 Vite plugin（`electron/coop-hub-dev.cjs`，dev server 設 `host: true`）在 dev server 內開 hub 並回傳區網 IP 與頁面埠，讓主機畫面顯示隊友要開的網址；也可另外執行 `npm run coop:hub`，重載後依 sessionStorage 重連。
- 找房間：有主機在房內時，hub（桌面版與 `npm run coop:hub`）每秒以 UDP 廣播（埠 `DEFAULT_COOP_PORT + 1`，各介面的 directed broadcast 加 255.255.255.255）宣告房間：名稱、主機陣營與階級（`showCoopLobby` 讀主機自己的 Career 填入）、人數與 `COOP_HUB_VERSION`；`?role=info` 連線回同一份 JSON 後關閉，不佔座位。桌面版大廳開著時主程序收聽該埠，把來源 IP 與內容轉給頁面；網頁版無法收 UDP，只問開啟本頁的那台電腦。`CoopRoomList` 解析、去重並淘汰 4 秒沒宣告的房間；手動輸入 IP 保留為備援。
- `CoopSession`（`CoopLink.ts`）管理連線狀態、在線座位（`peers`／`isPeer`）與訊息分派；`send(message, to?)` 預設送全體客機（客機一律送主機），listener 收到發送者座位。控制訊息用 JSON，世界快照用 `CoopProtocol` binary 格式。
- `CoopLaunch`：主機的 `launchCareerCombat` 每次啟動都廣播設定與 Career／RPG／Campaign 存檔位元組及 `sagaburst*` session；客機暫存後整頁重載，`main.ts` 在所有恢復路由**之前**處理。任務中客機的 `gameStorage()`（`src/save/GameStorage.ts`）換成主機存檔的記憶體副本，客機自己的 session 先備份、離開後還原，因此客機 localStorage **不被讀寫**。同一 launch id 不重複重載。
- 場景切換：主機切換 Game／Town／競技場／試煉／越獄時宣告新場景，房間內所有客機跟著重載（`hello` 的客機單獨收到目前場景）；`end` 或斷線時客機顯示返回畫面。戰場在 `launchCareerCombat` 開始載入時就宣告；Town、競技場、試煉、越獄由 `CareerTownEntry` 在建場景**之前**以 `announceCoopSceneEarly` 宣告（戰場返城為 `announceCoopTownReturn`），id 暫存於 sessionStorage，場景就緒時以同一 launch id 再宣告，所以客機與主機並行載入、不再重載，只重送 `ready` 與私兵；暫存 id 只給同種場景沿用。主機從戰場返回主選單送 `end`。
- 主機離席：新手教學與練習場是單人場景，不建 `CoopHostMission`；`launchCareerTutorial` 以 `announceCoopHostAway` 通知客機（之後 `hello`／`ready` 的客機也會收到 `hostAway`），客機留在主機最後的 Town，直到主機宣告下一個場景。
- 客機離開：各場景客機的暫停選單（Esc 或釋放指標鎖）只有「繼續」與「離開房間」（`leaveCoopGuestRoom`），不提供存檔或「上一頁／返回主選單」——那些會拆掉主機鏡像或重載回同一任務。

## 角色與模擬

- 客機 Player 由 `coopGuestPlayerSource` 從**客機自己的存檔**建立（外觀、英雄／Tier、HP、技能、裝備、坐騎），並帶入主機目前任務／賽馬狀態；客機沒有可讀的生涯存檔時，等待畫面先讓客機選出征身分（`CoopGuestQuickStart`：文明、滿等指揮官、每種武器與盾牌的最強款（`strongestItemIds`）與全部坐騎進背包、私兵階級／兵種／重騎／人數），選擇只存在本分頁 session（`COOP_GUEST_QUICK_START_KEY`，launch 切換 session 時保留），由 `buildCoopGuestQuickStartProfile` 建出角色與私兵，存成本分頁的 session 生涯（`COOP_GUEST_SESSION_CAREER_KEY`，經 `coopGuestSessionCareerStorage` 以 `CareerProfileStore` 讀寫），城鎮服務、軍功、賽馬獎勵與技能都寫進它（`coopGuestCareerStorage`），跨場景保留、離開分頁即消失，不寫任何生涯存檔；選定前收到的主機 launch 先暫停（`listenForCoopLaunch`），選定後才跟上。沒有選擇時才退回主機陣營的全新新兵。絕不沿用主機角色。場景內換裝或換坐騎只存在這一頁記憶體；技能以 `commitCoopGuestSkills` 只寫回 `skills`（逐項保留較高進度，存檔已換成別的生涯就不寫）。
- 主機先載入客機英雄與裝備再建傀儡（`lookReady`），傀儡最大 HP 用客機實際值（`applyCoopMaxHp`）；各場景以 `coopGuestCharacterAssets` 預載。
- `CoopHostMission`：每個 NPC／坐騎分配 wire ID，生成訊息帶 `NPC.networkDescriptor` 與目前武裝，武裝改變時重送。每個客機座位一個 slot（傀儡、坐騎、私兵、戰績、已送出的 actor／建物 HP），生成與快照逐座位送出，快照的客機 HP 是該座位自己的。每位客機另外收到**其他客機**的傀儡與坐騎（`partner`，只供顯示與碰撞，命中不受理）與其他客機的投射物。敵軍照一般規則鎖定並傷害傀儡。客機的命中由主機以該座位的傀儡為來源經 `damageNpc`／`damageMount` 套用。客機斷線只移除它的傀儡與私兵，戰績留著供重連。場景以 `guestProxies`／`seatOf`／`proxyOf` 取得各座位傀儡；`applyGuestHit`／`applyGuestStructureHit` 帶出手的傀儡。
- `CoopGuestMission`：建出場景後移除本機 NPC 與坐騎（只留自己的坐騎），略過生成排程、任務規則、`battleController` 與 AI，由 `updateWorld` 套用快照。`NPC.updateCoopPuppet`／`Mount.updateCoopPuppet` 只負責呈現。`DamageRouter.setDamageInterceptor` 把客機 Player 的命中轉給主機，回傳結果只用於畫面回饋。客機 HP 以主機為準，**只有墜落傷害**在本機先扣再同步。投射物只用顯示用的 `ArrowProjectile`。
- 敵我光暈：城鎮反擊、決鬥、指揮權與四門守城只存在主機，所以主機對每個世界 NPC 算 `allegianceRimAttitude`，只在改變時以 `rim` 訊息（`[wire id, 代碼]`）逐座位送出，客機重建場景時全部重送。客機把它存進鏡像的 `NPC.coopRimAttitude`（收到前為中立，換裝重建沿用），**只供光暈顯示**，`hostileToPlayer`、AI 與命中都不讀。主機身體與其他客機不帶此值，照傀儡規則顯示為友軍。
- 可命中名單：場景可提供 `guestMayHit`（每次快照建一次判斷式），主機把不受理客機命中的世界 NPC 標為 spared，只在改變時以 `spare` 訊息（`[wire id, 0|1]`）逐座位送出；客機以 `CoopGuestMission.canHit` 讀取，沒收到時一律可打（戰場、競技場不提供）。城鎮用 `coopGuestMayHitRule`，與 `coopGuestHitsTown` 同規則：敵方一律可打，居民只在主機自己出手也會引發敵對時可打，四門守軍、受保護居民與私兵一律 spared，客機的刀、箭、拳與衝撞穿過它們，不會卡在友軍身上、打不到後面的敵人。
- 玩家之間的碰撞：各場景在本機碰撞後呼叫 `separateLocalPlayerFromPeer`（戰場用 `separateLocalPlayerFromPeers`，主機對所有傀儡、客機對 `peerBodies`），只推自己（騎乘時連同坐騎），把其他玩家視為固定，避免互相拉扯。

## 攻城車、城門與可破壞建物

- 場景以 `siegeRamps`／`siegeGates`／`siegeMirror`／`structures` 接入橋接。客機釋放自己的攻城部署（Town `releaseForCoopGuest`、Game `CampaignSiegeAssault.dispose`），由 `CoopSiegeMirror` 以 `MobileSiegeRamp.mirror` 建出顯示用車輛並外推；車輛碰撞、走道與對接通道照常加入客機 obstacles。
- 兩頁使用一致的 key：`ramp:<id>`、`gate:<id>`、`obstacle:<index>`（依建置順序）、`barricade:<index>`（Town 四門拒馬，`TownWorld.gateBarricades` 的建置順序；Worker 的頁面存檔沒有任務，由 `TownScenePlan` 依 Worker session 照樣建出）。`damageObstacle` 的 interceptor 把客機命中轉給主機，主機依自己的規則套用（Town `damageSiegeStructure`、Game `isDamageableBy`），HP 變動以 `structures` 回傳。
- Town 客機的近戰照主機 `TownScene.melee` 的順序判定（`resolveCoopGuestMeleeContact`）：刀身或上一幀到這一幀的揮刀軌跡碰到的攻城車／城門先吃這一擊，之後才找士兵；否則推車與護送的士兵會擋下所有砍向車的刀。
- 只歸主機規則管的場景物以 `syncedStructures` 接入：Town 建築與營帳 `building:<id>`（`TownWorld.buildings` 的 id）。HP 跟 `structures` 同一則訊息送出，客機套用後呼叫 `onStructuresApplied`（Town：`refreshDamage` 與導航同步），所以天襲、斬首等任務的破損與廢墟在客機和 Worker 戰鬥的畫面上照樣出現。客機打它們不會轉給主機。

## 指揮權

- 任務屬於主機：主機照單人規則指揮正式部隊與自己的 HR；客機只能指揮自己的 HR 私兵。
- 客機私兵來自客機存檔或本分頁的出征身分（`coopGuestOwnSquad`，唯讀），由主機以 `spawnPersonalSquadActor` 生成並模擬（主機先收下名單，場景的 `guestSquad` 允許時才生成：戰場隨時、城鎮只在任務期間；生成點用 `guestSquadSpot` 在客機身後找 `guestSquadSpotClear` 判定的空位，城鎮以 `civilianBodyClear` 判定；城鎮任務中由 `TownMissionCombat` 的 `coopGuestSquads` 當指揮部隊模擬）；不帶 `player-personal` ownership，`ArmyCommandController._acceptsNpc` 一律拒絕，主機選單碰不到。客機用只操作 `CoopGuestMission.ownSquad` 鏡像的指揮控制器，命令轉送主機套用；Follow 改為跟隨主機上的客機傀儡。客機列陣 command ID 依座位加偏移（`guestFormationId`），避免與主機及其他客機衝突。
- **全軍指揮轉送**（`TownCommandRelay`，預設關閉，只供「一名玩家、Worker 模擬、頁面繪製」的原型）：兩端各呼叫 `TownScene.startCommandRelay()`。頁面的選單只送出命令與列陣位置，由模擬端原本的 `ArmyCommandController`／`FormationController`（`commandFrom`、`placeFrom`）授權、存檔與執行；模擬端每 0.25 秒回報名單、兵陣與守城戰況，平時只送差異（鏡像士兵的小隊編號含私兵、平民；待命私兵能否直接接令也由模擬端以 `standbyOrders` 回報），頁面接上時以 `sync` 要完整名單，每次下令後重送全部命令。單人玩家由模擬端自己的 Player 與士兵同一輪模擬（`SimulatedPlayer`，城鎮與獨立戰場皆然）：頁面每幀送按鍵、視角、瞄準與換裝（`playerControls`），模擬端結算後回傳該步的位置、朝向、生命、體力、箭數、坐騎與提示（`playerStep`），頁面用自己的 `Player.update` 播放。進場時以模擬端的武器狀態為準：模擬端在頁面回報 `handsSynced` 之前每步都附上自己的 `hands`，頁面收到後套用，之後才回送自己的換裝，避免頁面未備戰的副本把任務開局拔出的武器收回或取消裝備。命中、格擋與扣血只在模擬端成立；頁面玩家設 `simulatedElsewhere`，本機不再扣血。跟隨與兵陣領隊讀的就是這名 Player，不送出主機分身，不另建客機私兵也不送 `missionMerit`。上下馬與撿拾由頁面以 `playerInteract` 交給模擬端；坐騎選單只送 `mount`，狀態隨軍情報告的 `mounts` 回來。命中音效、傷害數字與玩家相關戰鬥事件以 `playerFeedback` 送回頁面。手動存檔、勝負結算與返回城鎮皆由模擬端組裝現行格式的 `CareerProfile`（`sagaburst_career_v2`）後以 `relaySave` 傳回頁面寫入真實 `localStorage`（頁面不另行寫檔，落盤失敗只重試寫檔、不重複結算）；讀檔由模擬端自己的存檔恢復玩家，`sync` 只回傳已結算結果。一般連線合作不啟用，客機仍只能指揮自己的私兵。
  - 攻城軍進場前，主機用 `reserve`（只走 Worker 通道，每位客機一次）先送已預建但未進場士兵的描述；頁面以 `MirrorReserve` 分幀先建好，之後同 wire id 的 `spawn` 只需放置。放置與補建共用每幀預算，所以 `spawn` 之後鏡像可能晚幾幀才出現。
  - 頁面在 Worker 回報 `started` 後經 `enterMirroredWorkerBattle()`（`src/worker/WorkerBattleEntry.ts`，城鎮與 `Game` 戰場共用）先加入（`startCoopGuest()`／`startCommandRelay()`），載入畫面要等 `waitForCoopMirror()`（`CoopGuestMission.mirrored`）才移除：`ready` 之後的第二份快照代表主機第一輪送出的 `spawn`、攻城器械與建築都已到達並建好，玩家進場時友軍與敵軍已在畫面上；任務結束或斷線時也會放行。Worker 戰場由重新載入的頁面開啟，選任務那一下點擊鎖不住滑鼠，因此 `Game` 不顯示「點擊進入戰鬥」畫面，直接進戰場，玩家在戰場上第一次點擊時鎖定滑鼠（與城鎮相同）。在那一下點擊之前，`Game` 的 Worker 戰場停住不動（`GameRelayHost` 收到頁面的 `begin` 指令才開始模擬，期間仍送快照與 HUD），頁面在戰場上顯示「點擊畫面開始戰鬥」提示；`?nolock` 時頁面直接送出 `begin`。城鎮 Worker 不暫停模擬，但四門守城的準備倒數要等頁面第一次鎖定滑鼠（或 `?nolock`）送出 `TownCommandRelay` 的 `begin` 才開始；不經 Worker 時同樣等玩家第一次點擊進入遊戲。
  - 數 MB 的訊息（`relaySave`）用 `CoopSession.sendLarge`：Worker 通道直接交付物件，不再編成第二份 JSON；真正的連線仍走一般 `send`。
  - Worker 戰場的打擊回饋：`PlayerFeedbackRelay` 立即送出與玩家有關的事件；其他 actor 之間的命中事件與帶位置的一般命中音效先排隊，每個 Worker 步進以一批 `world` 訊息送出（各有上限）。頁面以 `showPlayerFeedback` 的 `world` 交給 `CombatFeedbackDirector.handle` 只做呈現（火花、受擊、音效），不進 `combatEvents`，戰績與經驗不會重算。

## 城鎮

- 主機的 `TownScene.start` 建立 `CoopHostMission` 並宣告 `town`；客機以 `startCoopGuest` 移出本機 actor、顯示主機鏡像。主機快照經 `NPC.live`／`Mount.live`（`LiveActorRegistry`，弱參照）收集所有 actor，不需各控制器回報；隱藏狀態以 `ACTOR_HIDDEN`／`MOUNT_HIDDEN` 同步。戰陣盾姿（龜甲陣頂蓋、前排蹲盾等）放在 actor flags 第 8–10 位元（`encodeShieldPoseFlags`／`decodeShieldPoseFlags`），鏡像以 `NpcPuppetFrame.shieldPose` 擺出同一盾姿；Worker 戰場的頁面也走這條。
- 盾牌耐久耗盡放在 actor flags 第 11 位元（`ACTOR_SHIELD_BROKEN`），鏡像以 `ShieldState.adoptPeerBroken` 拿掉盾牌；鏡像自己不承受主機的命中，沒有這個位元盾牌會一直留在手上。主機射出的箭在客機頁面（含 Worker 戰場畫面）走 `ArrowProjectile.updatePresentation`：碰到鏡像的身體、盾、坐騎、牆或地面就停下並插在上面（Town、Game 都一樣），不扣血也不送事件，傷害仍只由主機結算。
- 客機在城鎮不能接任務、使用 Tab／Q 或指揮。可騎自己或本頁的馬（`keepCoopBorrowedMount`）；借馬廄馬時以 `stable:<index>` 回報，主機 `syncCoopLentHorse` 把每位客機借走的馬移出場景，歸還後放回；`townState.lent` 告知各客機哪些馬已被其他隊友借走，那些馬不能再借（同一匹以低座位優先）。
- 主機開選單時，隊友在線且無結果、賽馬或退休終局，`coopWorldKeepsRunning` 讓城鎮照常模擬、只暫停主機操作；結算與返城仍等選單關閉。
- 城鎮敵對（同進退）：客機命中由 `coopGuestHitsTown` 依主機出手的同一分流處理——敵方 NPC／坐騎走 `hitFieldNpc`／`hitBattlefieldMount`，居民與城鎮動物走 `prepareDamage` → 傷害 → `activateHostility` → `persistCasualties`，所以任一方打居民都觸發全鎮追擊。`combatAllegiancesHostile` 把傀儡視為玩家方；`TownMissionCombat` 把所有活傀儡（`coopPartners`）加入名冊、grid 與敵方對手清單，命中經 `damageCoopPartner`（帶被打的傀儡）。`coopTeamDown`：所有玩家都倒下才 `player_defeated`。四門守城的省略計算（靜止跳幀、遠處外推）以主機鏡頭和每位活傀儡中較近者判斷，隊友 64 m 內的 actor 視為在畫面內，不會在客機眼前凍住或滑行；渲染 LOD 仍只看主機鏡頭。主機結算後送 `townResult`，客機僅以 `formatCoopTownResultNotice` 顯示結果通知，不寫入或強制叛變客機自己的單人存檔。
- 客機服務：`TownScene` 的 `store`／`profile` 換成客機自己的，商店、坐騎、HR、晉升、Tab 裝備照原規則，但改走 `commitCoopGuestProfile`——**只寫角色與技能，不寫城鎮世界**（指揮隊、巡邏、巨鷹駐軍、私兵部署、任務）。接任務、教學、劇情與退役對客機關閉；敵對時服務暫停（`townState`）；找服務 NPC 用主機鏡像位置（`servicePoint`），服務問號也移到對應的鏡像 NPC 上、依客機的 `serviceAvailable` 顯示。主機離席（`hostAway`）時城鎮視為和平、服務全開；主機沒鏡像過的服務居民由客機本頁的居民原地待命代替。沒有生涯存檔、也沒選出征身分的客機不開放服務；選了出征身分的客機以本分頁的 session 生涯使用服務。

## 客機軍功（各算各的）

- 主機把客機本人與客機私兵的戰鬥事件記為客機戰績（`recordCoopGuestEvent`；Town 只在四門守城期間記錄）。主機結算保存後以 `missionMerit` 逐座位送出各自的戰績與勝負（每座位一次），客機用**與主機相同的公式**（`careerMissionMerit`；前哨用 `calculateMerit`）計算，經 `commitCoopMissionMerit` 寫入。Town 結算後 `notifySettled`，客機重讀自己存檔，避免之後的服務用舊資料覆寫軍功。
- 客機私兵技能：主機生成客機私兵時套用其存檔技能（`parsePersonalSquad` normalize），並以 `recordCoopGuestSquadSkillXp` 逐座位累積客機私兵技能經驗，隨 `missionMerit` 的 `squadSkillXp` 送回；客機在 `applyCoopMissionMerit` 與軍功同一次保存入帳（同一 `claimedBattleIds` 防重複）。
- 賽馬：所有玩家與指揮官同場。`CareerRaceController.coopRacers` 依座位推進只存在於執行期的騎手，不寫 race session 或存檔；`raceStatus` 逐座位送出各自進度與 `winner`。`coopGuestRaceWinner` 判定最快的客機比主機與指揮官先合法完賽時，主機這場鎖定為 loss，只對該座位送出 `raceAward`；客機以 `commitCoopRaceAward` 寫入，同一主機 session id 只發一次。

## 競技場與越獄

- 共通：計時、勝負、checkpoint 與結算只由主機執行；客機不讀主機存的玩家狀態，一律從主機旁邊起步；客機命中只限主機標記為 `target` 的對手。
- 單挑（最多 4v1）：`CareerDuelArenaScene` 宣告 `arena`；對手攻擊最近的活人（`setMissionCombatTarget`），客機命中只限對手（`canDamageOpponent`）。`CareerDuelController.coopPartnerAlive`：任一隊友活著時玩家死亡不算落敗。空手違規判定把隊友事件視為玩家來源，但隊友傷害不計主機戰績。城鎮內單挑場地不支援合作。
- 小隊試煉：`CareerArenaCombatScene` 宣告 `trial`；傀儡加入我方，傷害走 `damageBodyFrom`，`counts()` 把每個活傀儡各算一名我方。客機命中只在 `fight` 階段有效。客機軍功以 `arena-squad-trial` 照單人規則計算，劇情邀請的固定獎勵只給主機。
- 越獄：同一 scene 在主機開始越獄時宣告 `prison`，客機重載跟進。客機徒手起步、不能換裝或騎乘，在主機端是一名戰俘。拾劍只是請求（`prisonPickup`），主機依自己的規則以該座位的 `prisonCoopPartnerId(seat)` 寫入 `swords` 並保存（座位 1 沿用既有的 `coop-partner`，座位 2、3 為 `coop-partner-2`／`-3`，parser 以 `isPrisonCoopPartner` 接受；既有存檔不受影響），再以 `prisonState` 同步；客機只更新記憶體副本，每人一把。任一客機逃出記為它的 id（`escapedBy`）。客機只以 `commitSkills` 保存技能；主機成功保存後送 `missionMerit`（`kind: 'prison-break'`，收據 `<主機任務 id>:prison-break`，與原戰役收據分開），客機只加固定逃脫軍功一次，失敗不扣。
