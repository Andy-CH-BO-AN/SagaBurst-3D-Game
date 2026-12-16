# 角色資產與動畫

範圍：人物資產 registry、普通士兵／英雄職業、LOD、戰鬥動畫事件與裝備姿勢。索引與共通規則見 [ARCHITECTURE.md](../ARCHITECTURE.md)。

LOD 門檻與普通士兵 HP 以程式常數為準（`src/world/HumanoidAssetRegistry.ts` 的 `HUMANOID_LOD_DISTANCES`、`src/combat/OrdinarySoldierProfile.ts`）；本檔只記擁有者、不變條件與禁止事項。

## 人物資產

- 軍用 `viking-hero-t4`／`viking`／`roman` 以交付來源的骨架與動畫接入，靠明確 `selectedSource` 契約；**不冒用 T5 來源骨架**。三個 LOD 沿用 `SelectedLodPose`。
- 同角色、相同 joints 與 inverse bind 的 mesh 共用 Skeleton；**不同角色不共用可變骨骼**。geometry、material、texture 與 clip 為共用模板，每個角色持有獨立 skeleton、mixer、socket 與動作狀態；`CharacterVisuals` 提供共用 `CharacterRig` 契約。
- 居民與商人由 `CharacterVisualConfig.civilian` 與 `civilianStyle ?? faction` 選擇 `roman-civilian`／`viking-civilian` 的獨立來源模型。Town 由實際 roster 推出所需平民 faction，於建立居民前 await；一般 preload 不載平民。
- Fitted civilian 與 Shadow 的 LOD 以 `sharedLodPose` 驗證同一 bind 後共用單角色 pose，**各 LOD 內嵌完整動作**；明確 `bufferCompression: EXT_meshopt_compression` 的資產由既有 Three 隨附 MeshoptDecoder 載入。
- `HumanoidAssetRegistry` 在產生角色前載入 manifest 與 GLB；**正式模式不以程序人物靜默替代失敗資產**。`HeroAssetCatalog` 集中 T4／T5 描述，`SETUP_PLAYER_HERO_IDS` 限制自由模式選角。`HeroCombatProfile` 共用 Player 與 NPC 的英雄數值，NPC **不套玩家技能**。
- 選定 T5 的三個 LOD 驗證相同骨架 bind 與動畫樣本後共用單一骨架與 mixer；來源 raw clips 保留。
- 實例銷毀與 render warmup 結束時只釋放各自的 skeleton bone texture，**保留共享 geometry、material 與 texture**。
- `CombatRenderWarmup` 除 compile／offscreen render 外，以 `uploadMaterialTextures` 上傳 warmup 場景、所有已載入人物模板（faction 與 asset ID）及遊戲場景（含隱藏 LOD 層與 LOD0-only 裝備）的材質貼圖；`renderer.compile` 不上傳貼圖，漏掉會在敵人首次進入 LOD0 的那幀才上傳而卡頓。
- 敵我邊緣光（`rendering/AllegianceRimLight`）：NPC 的 LOD0／LOD1 蒙皮身體依對玩家的態度換成共用材質變體（友軍藍、敵對橘、中立與死者不發光），在片段著色器依相機距離 26–30 m 淡出；變體每個來源材質與態度只有一份、隨來源材質銷毀，友軍與敵對共用同一 program，不增加繪製次數。態度只在該 NPC 的 `THREE.LOD.update`（被繪製且在 30 m 內）改變時才換材質；LOD2 與裝備不換。友軍＝PLAYER 陣營或任何 combatOwnership／co-op 身體；四門守城戰期間（`setAllegianceRimTownAllied`），未敵對的城鎮武裝居民也算友軍，平民不發光。巨鷹（`XongkoroVisual.bindAllegianceRim`）依 NPC 騎士的態度，用不淡出的 battlefield 變體套到全部三層 LOD，全場可見；玩家自己的鷹與無騎士的鷹不發光。合作客機的鏡像 NPC 不自行判斷，改用主機算好的態度（`NPC.coopRimAttitude`，見 [coop.md](coop.md)）。設定 `sagaburst_iff_rim_v1`（`CombatPresentationToggles` 的「敵我光暈」，含散兵戰 Esc 畫面）關閉時只把共用強度 uniform 設為 0，不換材質也不重編譯。

## 身分與職業

- `CharacterIdentity` 集中解析正式 `characterTier`、`heroArchetype`、文化陣營與模型／Profile。既有 `tier` 只作舊 roster 轉接；**明確衝突即拒絕**。
- `OrdinarySoldierProfile` 的基礎 HP 依陣營與 Tier 定義；Player 保留一次既有技能加成。Career 的 Recruit／Soldier／Veteran 決定 T1–T3；Captain／Commander 仍是原英雄。武器、護甲與臨時借裝**不改正式身分**。平民與特殊角色不進普通表。
- Roman／Viking T1、T2 使用 `roman-t1`、`roman-t2`、`viking-t1`、`viking-t2` 獨立資產；T3 保留 faction template。重建與來源見 `tools/tiered-faction-soldiers.md`。手指只從原手部權重重新分配，**禁止把衣物權重轉到手指**。
- `CareerProfile.eliteClass` 是獨立於軍階的進階職業（陣營預設為 `eliteClass: null`）。拜占庭只接受 Roman Captain／Commander 的本次服役軍功門檻，**不扣除餘額**；`CareerElitePromotion` 擁有資格與 staged profile，Town 先預載並建立候選角色再保存，失敗保留原角色。`byzantine-cataphract-t5` 目前沿用真實 Roman T5 資產。
- T4／T5 職業為兩條同規則的 `CareerClassRoad`（`classRoadOffer`／`applyClassRoad`；`T4_CLASS_ROAD`、`T5_CLASS_ROAD` 只擁有各陣營職業清單、門檻與存檔欄位）。T4 存 `t4Specialization`／`unlockedT4Classes`，T5 存 `eliteClass`／`unlockedCareerClasses`。第二職業以可用軍功永久解鎖、免費切換；通用 `canAppointCareerRank` 不處理 Veteran→Captain 與 Captain→Commander。
- 任命 writer 必須保存明確職業與永久解鎖紀錄；跨陣營、跨道路、重複或門檻不足的紀錄**被拒**。職業到英雄資產由 `CareerPlayerProfile` 的 `T4_CLASS_HERO`／`CAREER_CLASS_HERO` 對應；重甲職業僅 Career 玩家或明示的 identity 使用，NPC 預設 T4／T5 不變。升 T5 後外觀與數值**完全依 T5**，T4 紀錄只保留為存檔資料。重甲維京（`dragon-oathguard`、`ironblood-warlord`）移速倍率為 1.0，步行與騎乘相同。
- 所有 `*_heavy_cavalry` 的 T4／T5 在各模式固定使用重甲職業（`T4_UNIT_PROFILES`、`getT5ProfileForPreset`）；盾牌依陣營決定。`heavyT4Variant` 供特定 Captain／Commander 隊長取得重甲 T4，Ranger 保留遊俠身體。
- `CareerHeroClasses` 是兩陣營 Captain／Commander 各職業與中文名稱的唯一來源。HR 私兵以 `PersonalHeroVariantAssetId`（`roman-centurion-t4`／`viking-heavy-hero-t4`／`byzantine-cataphract-t5`／`viking-heavy-hero-t5`）明確保存重甲身分，**身分不由裝備推斷**。
- 1v1 Duel 的 T4／T5 在兵種與 Tier 後多一步職業選擇（`CareerDuelClasses`），存為 `activeMission.duelClassId`；缺值或不合法時沿用居民原職業。非原職業由 `CareerDuelController` 以場景 factory 生成暫時對手，原居民隱藏停放且**不被修改**，結算或 cleanup 時銷毀暫時身體。
- Town 士官長 `deployment` 是 T5 重騎兵指揮官（`characterTier: 5`，roster 仍為 T4 紀錄）；士官長武器與盾牌僅在持有預設 token 時以 T5 class kit 覆蓋；坐騎使用現行 native token，**載入時不補發**。

## 戰鬥動畫與事件

- `CharacterCombatAnimator` 擁有一次性攻擊與釋放事件；Player 與 NPC 在事件到達時造成傷害或產生投射物。完成或取消後回到最新 locomotion；換裝取消未完成動作，**不補發事件**。
- 徒步單手斧與戰槌由實際裝備的 `animationKind` 選擇共用 `axeAttack1HFoot`，**不以斧頭 mesh 判斷**；騎乘與雙手仍走原 action。Roman hero 在預載時由 `BanditFootAttack` 從同一 Bandit 來源產生共用模板。
- 三套新模型的完整長斧來源動作透過 manifest 的 `meleeCycleSeconds` 與 events 轉換到 gameplay clock，**不截短來源片段**。
- Roman 動態雙手斧 socket 與來源校準的斧頭握點在 mixer 後同步到正式武器 pivot，物理握點與刀尖使用相同 transform。受擊 overlay 不取消攻擊事件或修改傷害。
- NPC 非戰鬥時使用一般 locomotion，**不自動套用持弓準備姿勢**；失去瞄準時解除搭箭與蓄力。
- `CharacterEquipmentPose` 在 mixer 後套姿勢，下一次求值前還原；`bakedEquipmentActions` 標示已烘焙握點的動作，**資產與 runtime 不能同時擁有同一關節修正**。
- 拳擊為獨立 `punchCombo`／`punchRight` action，由 Animator 單一時鐘發出接觸事件。`UnarmedCombat` 以實際掌部軌跡追蹤目標，接既有傷害歸屬與獨立技能 `unarmed`，**且不呼叫結構破壞**。徒手 XP 只由權威傷害事件發放；讀檔**不轉換 `archery`**，也不補齊歷史技能。有效拳頭傷害以 `attackSource: unarmed`／`weaponId: unarmed` 識別，`SoundManager.playPunchHit` 缺檔時安靜略過。
- `InventoryManager.activeMelee` 只回傳實際取出的近戰武器，**空裝備不 fallback 長槍**。
- `HUMANOID_LOD_DISTANCES` 是人物 LOD 門檻的唯一來源。LOD0 是裝備 socket authority；切換、fade、seek 必須補齊姿勢與時間，**不能重播 gameplay 事件**。
- 陰影 pass 中，LOD1 NPC 人物改以同一人物的 LOD2 網格投影（畫面仍畫 LOD1）：`Lod1ShadowProxy` 只在 LOD1／LOD2 蒙皮網格**共用同一 Skeleton、bind matrix 與 bind mode**（姿勢必然相同）且兩層不含剛性或多材質網格時採用，否則維持 LOD1 投影；LOD0 不變、LOD2 不投影。由 `ShadowCasterCulling` 在 `shadowMap.render` 期間暫時切換並於結束（含例外）還原；`Game` 與 `TownScene`（含四門）的 NPC 都傳入 `characterVisualGroup` 加入此政策；坐騎不適用。
- 遠處（> 35m）且無武器動作的徒步 NPC，兩次姿勢求值之間由 `RigidVisualCarry` 整體搬移：只更新要畫的節點與 LOD，中間節點的 `matrixWorld` 可能是舊值，**世界查詢必須先 `updateWorldMatrix(true, …)`**；在姿勢求值之間仍會變動的部件（斧、鎚）由 `live()` 回傳並每幀重算。鏡頭外休眠的 NPC／坐騎根節點未移動時整棵略過。
- 遠處（60 m 起，回到 55 m 內解除）、鏡頭內、徒步且只在站立／走／跑的 NPC 由 `FarCrowd` 共用姿勢成批繪製：同外觀、同裝備、同盾姿的第一人照常求值並錄下實際繪製結果，其餘人只累積動作時間並以 root 矩陣擺放，自己的 `characterVisualGroup` 隱藏（`NPC.farCrowdDrawn`）。**外觀或盾姿改變時仍先自行求值一次**，離開共用姿勢時立即補求值；這段期間骨架 local pose 停在上次求值，世界位置仍由 `updateWorldMatrix(true, …)` 取得。騎乘、屍體、武器動作、受擊與無法合批的裝備一律自行繪製；新增會影響遠處外觀的姿勢輸入時須納入 `MixerController.holdSharedPose` 的 key。
- 城鎮的「看不見」包含被擋住：`TownScene.isBodyInView` 另以 `world/OcclusionHorizon` 排除完全被城牆、塔基、關閉的城門或完好建築的牆遮住的人，沿用鏡頭外的視覺睡眠。**被擋住只影響繪製與姿勢，思考頻率仍只看鏡頭範圍**（`isActorFramed`），否則戰況會隨建築位置改變。**判斷只能偏向看得見**：`TownWorld.sightBlockers` 只交出落地、不透光的盒，牆高取整段最低處，建築只取標為 `wall` 的牆面（不含屋頂與擺設），牆頂有縫的武器店與馬廄不列入；牆、門、建築改變時須呼叫 `markObstacleTopologyChanged` 才會重建。
- 看不見的步兵（35 m 外且不在視野內，`setVisualSleep` → `MixerController.setUnseen`）換走／跑／站時只記下新步態，骨架保留上次姿勢；拉弓途中只記進度，放箭前補算一次。重新可見、出手、死亡，或盾牌／武器／握持狀態與上次姿勢不同時**必須立即補算**，因為箭矢與近戰判定仍讀這些骨架。新增會影響手臂或盾牌位置的 `EquipmentPoseState` 欄位時，同步加入 `holdsUnseenPose()` 的比對。
- 看不見的步兵揮砍時同樣保持視覺睡眠，動作時鐘與命中事件照常推進，骨架只累積時間（`owePose`）。**任何要讀這些骨架或武器位置的程式必須先呼叫 `settlePose()`**：揮砍者只在 `mayHitWithin(dt)` 的命中窗口取樣武器，被打的人由 `prepareTarget`、`isHeadshotContact` 補算，`getWeaponTipPosition`／`getWeaponGripPosition` 自行補算，切換 clip 與重新可見也會補齊。騎乘、徒手與程序化動作不延後。換動作時同樣只推進 mixer，裝備修正與 socket 先欠著（`MixerController.undressed`），由下一個讀取者補上；騎乘、徒手與死亡除外。遠程瞄準與放箭會讀弓弦位置，新增這類讀取時也必須先 `settlePose()`。
- 距離節流只減少視覺求值；AI、移動、攻擊事件與 gameplay timer 每幀推進。
- 打擊感（`camera/CombatFeel`）只訂閱已結算的 `CombatEventStream`：本機 Player 參與的命中加鏡頭 trauma（只轉相機，瞄準射線與投射物不動），並以 `holdForImpact` 讓攻守雙方的 Animator 時鐘停頓。`HitStopClock` 在停頓後以至多 2× 補回被停的時間，**動作總時長不變**；新動作開始或完成時清除剩餘補償。區網合作中不停頓 NPC（主機時鐘權威）。玩家可關閉（`sagaburst_combat_feel_v1`）。`Game` 在建構子訂閱；`TownScene` 經 `presentCombatEvent` 呈現：路由事件與玩家直接命中走 `awardCareerDamageXp`，直接綁在任務控制器事件流的行動者（四門守城攻方、攻防中的建築命中）走 `defense.events` 訂閱，以事件物件去重，每個事件只呈現一次；以 ID 找行動者或坐騎一律用 `LiveActorIndex`，**不可逐事件走訪場景樹或全軍**；NPC 查找排除 `duel.isParkedResident`。
- 戰鬥回饋（`combat/CombatFeedbackDirector`）同樣只讀已結算事件，`Game` 與 `TownScene` 各建一個並從上述同一入口餵入，**每個事件只處理一次**：`combat/CombatFeedback` 決定命中特效種類、玩家傷害數字分級、命中標記、受傷方向與慘叫；`rendering/HitImpactEffects` 以兩個 instanced draw call 的固定容量粒子池畫火花、血霧、塵土與木屑，細節跟目標的人物 LOD 走（LOD0 完整、LOD1 數量減半且無閃光與血霧、LOD2 不生成；建築與假人依相機距離套同樣 10／30 m 分界）；`ui/CombatHitFeedbackUI` 畫準星命中標記、受傷紅暈與攻擊方向；`audio/CombatSoundscape`（`SoundManager.combatSoundscape`，共用 AudioContext、未解鎖時不排程）合成揮砍破風、擋格、慘叫（擋格與慘叫依 `SoundManager.isAudibleAtLod`，LOD2 不出聲）、低血心跳與三層動態配樂。傷害數字由呼叫端產生，事件先以 `DamageNumbers.prepareStyle` 標記同幀同數值的樣式。血霧與配樂開關為 `sagaburst_blood_mist_v1`／`sagaburst_dynamic_music_v1`（預設開）；三個表現開關由 `ui/CombatPresentationToggles` 統一呈現在主選單、訓練場與生涯暫停選單。所有陣營 NPC 在 LOD0／LOD1 受傷、以及 Player 受傷時播 additive 上半身 `playHitReaction`，不取消攻擊時鐘。方向性由 `combat/BodyReactions` 只轉 NPC 的 `characterVisualGroup`（gameplay root 與 heading 不動，武器掛手骨隨之）：身體命中時朝遠離攻擊者傾斜約 0.05–0.14 rad 後回正（騎乘、揮砍有效段、LOD2 不傾斜）；擊殺時以 `MixerController.deathFallOffset` 從該資產死亡 clip 首末鍵計算頭部落向（各資產方向不同，不靠假設），0.3 秒內轉身讓屍體倒向遠離擊殺者；`respawn` 歸零視覺旋轉。沒有自帶死亡動作的資產原本共用 additive 備用 clip（只轉 hips 本地 X 並下降，疊在 bind／待機上會 T-pose、側翻或手插地），`MixerController` 建構時改為每副骨架從 bind pose 產生的絕對 `death` clip（以 `boneInverses` 快取）：身體筆直對稱、雙臂垂於身側且掌心貼地，繞身體左右軸仰躺倒地；產生後把 clip 末幀套到該骨架、以最低的蒙皮頂點貼地（約 -0.02 m）整體上下平移 hips 軌道，盔甲、披風或體型較厚的資產不會懸空也不會陷地（無蒙皮網格時退回骨盆 0.12 m）；倒地在 bind 空間算好再換到 hips 父骨骼的座標（`roman`／`viking` 基本款的 hips 掛在 `root` 骨骼下，否則會站著死）。NPC 死亡時 `world/HeldItemDrop` 把武器、盾與弓 pivot 的子物件移到行動者根節點下的容器，0.4 秒內以最薄軸朝上平躺落地並避開身體（骨盆到胸口連線），pivot 本身留在手上（動畫與掛點每幀寫它），`respawn` 放回；不複製、不銷毀共用資源。插在盾上的箭改掛盾 pivot 內的空框架，隨盾落地。投射物停在盾、身體或坐騎時，`rendering/EmbeddedArrows` 以共用投射物幾何的固定容量 instanced mesh 把它留在命中處 10 秒：錨點依序為盾模型框架（`ShieldCollider.anchor`）、0.14 m 內的肢體節點、上軀幹骨（`torsoAnchor`，隨死亡倒地），坐騎掛根節點；可見性只看行動者根節點（骨頭本身標為不可見），LOD2 目標不插。未發出事件的城鎮建築命中由 `TownScene.damageBuilding` 直接呼叫 `structureImpact` 畫木屑。
- 屍體保留（`world/DeathFade`）：場景以 `retainCorpsesWhile(predicate)` 宣告保留政策（`Game` 整場戰鬥；`TownScene` 和平與任務期間都保留，直到整補／復原以 `NPC.respawn`、`Mount.restoreForTown` 讓行動者復活時屍體才消失；釋放只清除自己的政策）。NPC 的 `DeathFadeController(true)` 在 3 秒死亡動作後定格：`deathPresentationComplete` 照舊成立、不再推進 animator／mixer，但仍繪製並照常走 LOD；政策解除時下一次 update 隱藏。定格屍體的 root 在自身 `matrix` 與父層世界矩陣都未變時跳過 `updateMatrixWorld`（場景每幀傳 `force`，不能只看 force），被搬動時重算一次；骨架矩陣由既有 `installCachedSkeletonUpdate` 在無動畫時不重算。已定格、35 m 外且不在視野內的 NPC 屍體隱藏 `characterVisualGroup`（`NPC._sleepUnseenCorpse`），不再走訪繪製；倒地過程一律先播完，重新可見時補算一次世界矩陣。Mount 依同一政策（`corpsesRetained()`）：3 秒死亡動作後把夾住的死亡 clip 一次推到底並定格（鷹保留 corpse fall 落地後的姿勢、不再把視覺移出場景），之後不再更新動畫，`freezeSettledSkeletons` 讓骨架只在定格後（或屍體被搬動後）算一次、不再重算與上傳 bone texture；死坐騎不進 NPC 格網、投射物索引、城鎮 `canHitTownMount` 與 `Game` 的身體碰撞；政策解除時才隱藏。Player 的死亡呈現不變。死者不進任何搜尋：各空間格網原本就跳過 `dead`，`ProjectileTargetIndex` 重建時略過死者，命中當幀被擊殺的目標不觸發重建、下一次 `reset` 排除。重生、回收與任務控制器的 `deathPresentationComplete` 時機不變，被重用的行動者會帶走自己的屍體。

## 存檔與互動

- 一般 RPG 存檔使用 `sagaburst_game_v2`（version 2），保存 HP、最大 HP、正式身分、自訂 HP 來源、背包、技能、坐騎位置與飛行／未決墜落。只按保存的現行最大 HP 還原資源，**不換算歷史 Career HP、不由舊武器清單補背包、不由騎士座標補坐騎**。
- 自訂戰鬥與防衛戰役分別使用 `sagaburst_battle_config_v2`／`sagaburst_campaign_config_v2`，只存正式 preset IDs 與明確 HP 來源。獨立防衛關卡進度保留 `sagaburst_defense_campaign_progress_v1` 原 key 與格式。**不雙讀、刪除、覆寫或遷移舊 key**。
- `InteractionFocus` 與 `PickupPrompt` 讓 Game 與越獄共用地面互動選擇；E 只作用於先前顯示且仍在距離內的同一目標；`PlayerInput` 只接受實體按下邊緣。只有正式自訂戰鬥可在配置槽為空時自動裝備，其他 Game 模式收入背包。越獄拾劍**先保存再裝備**；開門、倒下、倒數或保存重試期間不提供拾劍提示。
