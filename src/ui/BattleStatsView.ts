import type { BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import { squadLabel } from '../battle/CommandTarget'
import { formatPersonalSkillXp } from '../career/PersonalSquadSkills'

function whole(value: number): string {
  return Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function renderHighlights(snapshot: BattleStatsSnapshot): string {
  const h = snapshot.highlights
  if (!h) return ''
  const items = [
    h.bestKillStreak >= 2 ? `<div><small>最高連殺</small><b>${h.bestKillStreak}</b></div>` : '',
    h.heaviestHit > 0 ? `<div><small>最重一擊</small><b>${whole(h.heaviestHit)}</b></div>` : '',
    h.headshots > 0 ? `<div><small>爆頭</small><b>${h.headshots}</b></div>` : '',
    h.perfectParries > 0 ? `<div><small>完美格擋</small><b>${h.perfectParries}</b></div>` : '',
  ].join('')
  return items ? `<div class="battle-stats-player-title">精彩時刻 <small>HIGHLIGHTS</small></div><div class="battle-stats-player-grid">${items}</div>` : ''
}

export function renderBattleStats(
  snapshot: BattleStatsSnapshot | undefined,
  showSquads: boolean,
): string {
  if (!snapshot) return ''

  const player = snapshot.player
  const squadRows = showSquads
    ? snapshot.squads
      .filter(squad => squad.startingMembers > 0)
      .map(squad => `
        <div class="battle-stats-squad-row">
          <b>${squadLabel(squad.squadId)}</b>
          <span>傷害 ${whole(squad.damageDealt)}</span>
          <span>擊殺 ${squad.kills}</span>
          <span>建物 ${whole(squad.structureDamage)}</span>
          <span>破門 ${squad.gateBreaches}</span>
          <span>存活 ${squad.survivors}/${squad.startingMembers}</span>
        </div>
      `)
      .join('')
    : ''

  return `
    <section class="battle-stats-result">
      <h2>戰鬥統計 <small>BATTLE STATS</small></h2>
      <div class="battle-stats-player-title">玩家統計 <small>PLAYER</small></div>
      <div class="battle-stats-player-grid">
        <div><small>個人傷害</small><b>${whole(player.damageDealt)}</b></div>
        <div><small>擊殺</small><b>${player.kills}</b></div>
        <div><small>承受傷害</small><b>${whole(player.damageTaken)}</b></div>
        <div><small>建物傷害</small><b>${whole(player.structureDamage)}</b></div>
        <div><small>破門</small><b>${player.gateBreaches}</b></div>
        <div><small>存活</small><b>${player.survived ? '✓' : '✕'}</b></div>
      </div>
      ${renderHighlights(snapshot)}
      ${snapshot.meritPlayer ? `<div class="battle-stats-player-title">玩家與授權部隊軍功貢獻 · 傷害 ${whole(snapshot.meritPlayer.damageDealt)} · 擊殺 ${snapshot.meritPlayer.kills} · 建物 ${whole(snapshot.meritPlayer.structureDamage)} · 破門 ${snapshot.meritPlayer.gateBreaches}</div>` : ''}
      ${formatPersonalSkillXp(snapshot.personalSkillXp) ? `<div class="battle-stats-player-title">私兵技能經驗 · ${formatPersonalSkillXp(snapshot.personalSkillXp)} <small>回 HR 付軍功升級</small></div>` : ''}
      ${snapshot.nativeDefenders ? `<div class="battle-stats-player-title">城鎮獨立守軍 · 傷害 ${whole(snapshot.nativeDefenders.damageDealt)} · 擊殺 ${snapshot.nativeDefenders.kills} · 存活 ${snapshot.nativeDefenders.survivors}/${snapshot.nativeDefenders.startingMembers}</div>` : ''}
      ${squadRows ? `
        <div class="battle-stats-squad-list">
          <div class="battle-stats-squad-title">小隊統計 <small>SQUADS</small></div>
          ${squadRows}
        </div>
      ` : ''}
    </section>
  `
}
