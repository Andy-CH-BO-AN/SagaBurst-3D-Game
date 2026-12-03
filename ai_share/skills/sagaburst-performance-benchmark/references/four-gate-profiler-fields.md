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
| `actorOtherRemainderMs` | 父段減去以上四段。含沒有 collector 的 `actor.update`、exclusive mode 前的 preamble、`armOuterSiegeTier`、判斷為假的外環檢查。 |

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
