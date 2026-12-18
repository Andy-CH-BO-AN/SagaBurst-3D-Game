# 編隊、傷害與戰績

範圍：部署編隊、CombatActorRef、DamageRouter、破甲與戰績。索引與共通規則見 [ARCHITECTURE.md](../ARCHITECTURE.md)。

盾牌吸收與 XP 數值以程式為準（`src/combat/ShieldBlocking.ts` 的 `SHIELD_CONFIG`）；本檔只記擁有者、不變條件與禁止事項。

- `BattleConfig.squadAssignments` 保存部署編隊；`matchesArmyCommandTarget` 是指令與 formation 共用的選取規則。UI 部署需分配全部相關 NPC；無手動計畫的診斷設定可用 deterministic fallback。
- `ArmyCommandSelectionMarker`（Game 與 TownScene 各一個）只唯讀 `ArmyCommandController.commandPreviewTarget`／`forEachCommandPreviewMember`，**不覆寫 `onNavigation`**；以單一 `THREE.Points` 批次錨定 `npc.group` 本地座標繪製，高於 `!` 圖示，Town 的 `?` 由場景抬高；凍結或 UI 占用時隱藏，dispose 時釋放自有資源。
- 騎兵錐形陣（`BattleFormationRuntime`）沒有獨立的 Charge：Attack 以最慢坐騎全速結陣接近，前排距敵 `releaseDistance` 內（或已接敵）即放開，騎兵經 `releaseWedgeCharge` 改為 Charge，以較快、較耗耐力的疾跑衝過敵陣並全程舉盾；全員穿過或逾時後在敵陣後方 `rallyBeyond` 處面向敵人重新入座、整隊後自動再衝。集結點座位落在不可通行處或有敵人時直接解散為 Attack。放開期間騎兵不在座位上，只有 Charge 以外的命令會讓他離陣；同一命令重下不會召回騎兵，UI 的衝鋒按鈕對錐形陣反灰。坐騎死亡的騎兵單獨離陣（依陣形模式改為 Attack／Defend，跟隨時回到入陣前的命令），錐形陣補位後以剩餘坐騎的速度前進。
- Charge 持續到衝刺耐力耗盡：任何 NPC 的 Charge 在耐力歸零時由 `NPC` 轉為 Attack（錐形陣放開的騎兵除外，其衝鋒循環由陣型結束）；整組存活成員都轉完時，`ArmyCommandController` 的 HUD／重生期望命令改為 Attack。
- 天氣（`Weather.activeWeather()`，由 Game 野戰依天空預設設定，城鎮任務進行中由 `TownScene` 依城鎮天空設定；平時城鎮、競技場與區網合作維持晴天效果；Worker 戰場由頁面以命令轉送分享自己的天空，Worker 照頁面的天氣模擬，與 `?noworkerbattle` 相同）以同一倍率調整 NPC 與 Player 的地面移速，以及 `BattleFormationRuntime` 的陣型步速，避免座位跑在士兵前面。
- 敵我判斷只有一個入口：`src/combat/CombatFaction.ts` 的 `combatAttitude`（陣營關係表加「玩家方部隊／合作傀儡與和平居民為友」覆寫），`combatAllegiancesHostile`、`combatAttitudeTowardPlayer`（玩家視角，`isPlayerHostileNpc`、NPC `hostileToPlayer` 與射向玩家的箭共用；城鎮報復或決鬥中的對手不論陣營都算敵人）與只知陣營時用的 `factionAttitude` 都包它。守城名單、警戒範圍、決鬥等場景規則只決定「這時要不要動手」，不另寫敵我。`.github/scripts/lint-combat-faction.cjs` 以逐檔 baseline 擋新增的直接陣營比對；非敵我用途在該行或上一行加 `combat-faction: <原因>`。
- `CombatActorRef` 在攻擊或發射時擷取穩定 actor、allegiance、faction、preset 與 squad 身分；延遲命中的投射物保留原射手。
- `DamageRouter` 統一角色、坐騎與建物傷害，回傳實際 HP 損失，包含盾減傷與 overkill 上限。死亡與摧毀事件**只在首次終止轉換時送出**。
- `CombatEventStream` 同步發送歸因事件；戰鬥**不直接依賴戰績 UI 或生涯軍功**。`BattleStatsTracker` 只做串流累計，不保存完整事件歷史。
- 真實盾牌吸收另發送 `hit_blocked`，只供接觸冷卻等 consumer 使用；**不偽造 HP 傷害，也不加入傷害或擊殺軍功**。
- 破甲（Armor Break）：攻擊者等級隨 `createPlayerCombatActorRef` 帶在 `CombatActorRef.armorBreakLevel`（NPC 不帶）。`ShieldState.absorb` 依此提高穿透份額（有上限），穿透部分成為 HP 傷害；盾牌與馬甲耐久**仍完整扣除**。玩家來源、目標為 NPC 或坐騎的 `hit_blocked` 是破甲 XP 的唯一來源（按被擋 Impact 與 `SHIELD_CONFIG.xpPerBlockedImpact` 計算）；各場景同步 Player 戰鬥等級一律用 `syncPlayerSkillCombatLevels`。
- 戰績是單場資料；`BattleStatsView` 共用呈現個人與編隊結果。Defense Campaign **不累計進攻建物指標**；生涯結算獨立消費有效結果。
- 爆頭：只由投射物查詢（`ProjectileContactQuery`）判定，命中身體且落在該角色頭骨（`headHitNode`，即 rig head）下 `HEADSHOT_BELOW_HEAD_BONE`、上 `HEADSHOT_ABOVE_HEAD_BONE` 之間時在 contact 標 `headshot`，因此各陣營身高與騎乘坐姿各自生效；沒有頭骨的目標退回 `HEADSHOT_MIN_HEIGHT` 固定高度；身體判定盒（`traceCombatSegment`）頂端同樣取頭骨上 `HEADSHOT_ABOVE_HEAD_BONE`（至少離基準 0.4 m），所以 2 m 級 T4／T5 英雄的頭打得到、騎兵頭頂的空中打不到；沒有頭骨時維持 1.8 m；`damageNpc` 與 `damagePlayer` 都在攔截器之前套倍率（合作模式轉送的是加倍後的傷害），事件帶 `headshot`。
- 臨場舉盾（`ReactiveGuard`）：AI 依目標的武器與動作（拉弓瞄準、近距離揮砍）及 NPC 射手放箭時通知的到達時間，按 tier 擲骰舉盾；自己出手、騎乘或持遠程武器時立即放下。只改舉盾姿勢，擋箭仍以盾牌碰撞體的實際接觸為準；不存檔。
- 完美格擋：`DamageRouter.isPerfectParry` 判定近戰盾擋——玩家須在舉盾後 `PLAYER_PARRY_WINDOW_SECONDS` 內擋下，AI 按 tier 擲骰；騎乘來源與巨鷹不可被格開。結果放在 `hit_blocked.parried`，由各場景的 `CombatFeedbackDirector` 經 `reactiveBody`／`parryablePlayer` 讓攻擊者中斷並暫停出手。
- `BattleStatsSnapshot.highlights`（爆頭、完美格擋、最重一擊、最高連殺）只供結算畫面；不進 checkpoint、不參與軍功，續戰後從零開始。
