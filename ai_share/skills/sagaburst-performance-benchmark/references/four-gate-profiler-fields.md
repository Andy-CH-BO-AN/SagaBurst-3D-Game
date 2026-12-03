# 四門 profiler 子段

這些欄位只在 `TownDevProfiler` 已 `enableAndReset` 時寫入。關閉時不呼叫 `performance.now()`。它們不是 leaf：`actorOther` 子段在 `actorOtherMs` 裡，`sceneGather` 子段在 `sceneGatherMs` 裡，兩邊的子段都加總回父段。JSON 與 console summary 都報 median / p95 / max。`compare-benchmark.mjs` 對缺這些鍵的舊 JSON 仍可跑，缺值的 delta 為 null。

敘述以 [SKILL.md](../SKILL.md) 的四門分段為準。

## `actorOtherMs` 的子段

| 欄位 | 意義 |
| --- | --- |
| `actorDeadUpdateMs` | 既有 `NpcSubphaseProfiler.deadUpdate`（DEAD exclusive mode）。不另做計時。 |
| `actorTownTravelMs` | profiler 打開時、actorUpdate 計時跨度內的 `updateTownTravel`，不含其內部的 `updateTownPeace`。 |
| `actorTownPeaceMs` | 同一跨度內的 `updateTownPeace`。 |
| `actorOuterSkipMs` | 判斷為真的 `canSkipHeldStationaryFrame` / `stepHeldStationaryFrame` 與 `canTierOuterSiegeStep` / `stepTieredOuterSiege`。 |
| `actorOtherRemainderMs` | 父段減去 dead / travel / peace / 已採取的外環跳過。下面五段再分割它。 |
| `actorOuterSkipRejectMs` | 有呼叫但沒走進去的 `canSkipHeldStationaryFrame` 與 `canTierOuterSiegeStep`。父段是 `actorOtherRemainderMs`。 |
| `actorRuntimeUpdateMs` | 四門主迴圈與 `updateRuntimeActor` 的 `actor.update` 牆鐘時間，扣掉 collector 已記入的 subphase。父段是 `actorOtherRemainderMs`。 |
| `actorLoopPrepMs` | 四門主迴圈每個 actor 的準備（civilian order、距離、frustum、grid 選擇、peers、obstacles），扣掉 `gridQuery`。 |
| `actorArmTierMs` | `armOuterSiegeTier` 區塊與其 grid 查詢。 |
| `actorOtherRemainderRestMs` | 餘段再減去 reject、runtime update、loop prep、arm tier。 |

`actorRuntimeUpdateMs` 的子段（各自扣掉 collector 時間，加總等於它）：`actorRuntimeExclusiveMs`（`_updateExclusiveMode`）、`actorRuntimeEquipmentMs`（`rebuildShield` / `setEquipment` / `poseLanceReady`）、`actorRuntimeTargetMs`（`_findTarget` / `_getTarget`）、`actorRuntimeFormationMs`（`_updateFormationMovement`）、`actorRuntimeStateMs`（idle / alert / chase / attack）、`actorRuntimePhysicsMs`（`_updateFootPhysics` 或 `finishControlledFrame`）、`actorRuntimeRemainderMs`。

`actorRuntimeStateMs` 的子段（依進入時的分支，加總等於它）：`actorStateRecoveryMs`、`actorStateIdleMs`、`actorStateAlertMs`、`actorStateChaseMs`、`actorStateAttackMs`。`actorChaseNavMs` 是 chase 內的 `_resolveChaseNavigation`，不另加。`actorHitCallbackMs`／`actorFireCallbackMs`（主迴圈近戰命中與 `fireNpc` 回呼）、`actorAttackSiegeNavMs`（attack 內的攻城障礙重新尋路）、`actorAttackSightMs`（attack 內遠程視線／`_findRangedTrajectoryBlocker`）、`actorSwitchMeleeMs`（任何 `_switchToMelee`）同樣只是明細，不加回父段。attack 另有四段明細（同樣扣掉 collector 已記時間、不加回父段）：`actorAttackPreMs`（進入到轉向前，含攻城重新尋路與視線檢查）、`actorAttackRangedPostMs`（遠程動畫後的弓弦外觀與放箭）、`actorAttackMeleeHitMs`（近戰揮砍軌跡與命中處理）、`actorAttackObstacleDamageMs`（其中砍城門／拒馬的 `damageObstacle`）。

`spikes`：`actorOtherRemainderMs` 最高的 5 幀。每幀有 `rank`、`frameIndex`、`segments`、`counts`，benchmark 再補上同 index 的 `cpuFrameMs` 與 `renderMs`。彙總 JSON 的 `summary.*.spikes` 取各 run 裡最高那一筆的那組。舊 JSON 沒有這些鍵。

`Game._loop` 的 `updateTownTravel` 不在此父段。actor 跨度前的 `updatePeaceResidents` 在 `missionFlowMs`。等待敵軍的 `updateTownPeace` 在 actor 跨度之後。

## `sceneGatherMs` 的子段

`sceneGatherMs` 是 `collectLiveSceneNpcs` 加上 `Lod2EquipmentBatcher.syncActors`，停在 `renderer.render` 之前。

| 欄位 | 意義 |
| --- | --- |
| `sceneGatherNpcListMs` | `collectLiveSceneNpcs`。 |
| `sceneGatherMatrixWorldMs` | `syncActors` 的 scene / camera `updateMatrixWorld`。 |
| `sceneGatherLodInstanceMs` | actor 迴圈的可見性、LOD 選擇、LOD2 instance matrix、`collectLod1`，以及 LOD2 pool commit。 |
| `sceneGatherLod1FlushMs` | `flushLod1`：非投射 LOD1 的 `isInCameraFrustum` 與 instance matrix。 |
| `sceneGatherRemainderMs` | pool reset、cull frustum 建立、`matrixWorldAutoUpdate` 切換，以及補齊父段的空隙。 |

Mixer 更新與 HUD 不在這個跨度。HUD 是 `hudMs`。人物 mesh LOD 在 `renderer.render` 裡。
