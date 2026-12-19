'use strict'
// Friend-or-foe is decided in one place: src/combat/CombatFaction.ts (`combatAttitude`,
// `combatAllegiancesHostile`, `combatAttitudeTowardPlayer`, `factionAttitude`). This lint stops new
// code from re-deciding it by comparing combat factions directly, e.g. `npc.faction === Faction.ENEMY`
// or `allegiance === 'ENEMY'`.
//
// Existing comparisons are frozen per file in BASELINE (many are not friend-or-foe: grid buckets,
// mission rosters, spawn sides). A file may go below its baseline but not above it; when you remove
// comparisons, lower the number so the ratchet keeps holding. A comparison that is genuinely not a
// hostility decision, or a deliberate exception, is exempt when the line or the line above carries a
// `combat-faction: <reason>` comment.
//
// Limits: only comparisons against a named combat faction are seen. `a.faction === b.faction` between
// two variables is not detected, because culture factions (roman/viking) use the same field names.
// Usage: node .github/scripts/lint-combat-faction.cjs [--print-baseline]
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..', '..')
const SRC = path.join(ROOT, 'src')
const OWNER = 'src/combat/CombatFaction.ts'
const NAMES = '(?:PLAYER|ENEMY|TOWN|BANDIT)'
const COMPARE = new RegExp([
  `Faction\\.${NAMES}\\s*[!=]==`,
  `[!=]==\\s*Faction\\.${NAMES}\\b`,
  `[!=]==\\s*['"]${NAMES}['"]`,
  `['"]${NAMES}['"]\\s*[!=]==`,
].join('|'), 'g')
const EXEMPT = /combat-faction:/

const BASELINE = {
  // Regenerate with --print-baseline only when lowering counts; never raise one to let new code pass.
  'src/Game.ts': 17,
  'src/arena/CareerArenaCombatScene.ts': 3,
  'src/battle/ArmyCommandController.ts': 1,
  'src/battle/BattleSpawner.ts': 1,
  'src/battle/FormationController.ts': 1,
  'src/career/BanditMissionController.ts': 1,
  'src/career/CaptainPatrolCommandController.ts': 2,
  'src/career/CareerBridgeBattle.ts': 4,
  'src/career/CareerCommandAuthority.ts': 4,
  'src/career/CareerDuelState.ts': 1,
  'src/career/CareerFieldBattle.ts': 5,
  'src/career/CareerMissionState.ts': 8,
  'src/career/CareerOutpostRoster.ts': 1,
  'src/career/CommanderFourGateDefenseController.ts': 1,
  'src/career/CommanderTownMissionController.ts': 3,
  'src/combat/BattleStatsTracker.ts': 3,
  'src/combat/CombatFeedback.ts': 1,
  'src/combat/MountImpact.ts': 1,
  'src/coop/CoopMission.ts': 2,
  'src/debug/CombatTrajectoryDebugger.ts': 1,
  'src/debug/HeroBenchmark.ts': 1,
  'src/debug/TownFourGateSiegePreview.ts': 1,
  'src/town/CivilianCommandSquadController.ts': 2,
  'src/town/EnemyEaglePatrolController.ts': 1,
  'src/town/TownCommandSquadController.ts': 2,
  'src/town/TownMissionCombat.ts': 12,
  'src/town/TownOutskirtsRules.ts': 1,
  'src/town/TownOutskirtsWarfareController.ts': 4,
  'src/town/TownRetirementFinaleController.ts': 2,
  'src/town/TownScene.ts': 35,
  'src/town/TownWorld.ts': 1,
  'src/ui/CombatTargetDisplayName.ts': 1,
  'src/world/DamageableObstacle.ts': 2,
  'src/world/NPC.ts': 9,
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (/\.tsx?$/.test(entry.name)) out.push(abs)
  }
  return out
}

function countFile(abs) {
  const lines = fs.readFileSync(abs, 'utf8').split('\n')
  const hits = []
  lines.forEach((line, i) => {
    const matches = line.match(COMPARE)
    if (!matches) return
    if (EXEMPT.test(line) || (i > 0 && EXEMPT.test(lines[i - 1]))) return
    for (let k = 0; k < matches.length; k++) hits.push(i + 1)
  })
  return hits
}

const counts = {}
const lineHits = {}
for (const abs of walk(SRC, []).sort()) {
  const rel = path.relative(ROOT, abs).split(path.sep).join('/')
  if (rel === OWNER) continue
  const hits = countFile(abs)
  if (hits.length) { counts[rel] = hits.length; lineHits[rel] = hits }
}

if (process.argv.includes('--print-baseline')) {
  for (const [file, n] of Object.entries(counts)) console.log(`  '${file}': ${n},`)
  process.exit(0)
}

let problems = 0
for (const [file, n] of Object.entries(counts)) {
  const allowed = BASELINE[file] ?? 0
  if (n > allowed) {
    problems++
    console.log(`${file}: ${n} direct combat-faction comparisons (baseline ${allowed}); lines ${lineHits[file].join(', ')}`)
  }
}
for (const [file, allowed] of Object.entries(BASELINE)) {
  const n = counts[file] ?? 0
  if (n < allowed) {
    problems++
    console.log(`${file}: baseline ${allowed} but only ${n} remain; lower the baseline in .github/scripts/lint-combat-faction.cjs`)
  }
}
if (problems) {
  console.log(`\n${problems} problem(s). Decide friend-or-foe with combatAttitude / combatAllegiancesHostile / combatAttitudeTowardPlayer / factionAttitude from ${OWNER}, or mark a non-hostility check with a "combat-faction: <reason>" comment.`)
  process.exit(1)
}
console.log(`combat-faction lint: ${Object.keys(counts).length} files within baseline.`)
