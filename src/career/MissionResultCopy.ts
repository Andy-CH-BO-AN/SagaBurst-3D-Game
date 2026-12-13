import type { CharacterFaction } from '../world/CharacterVisuals'
import type { CareerMissionKind, CareerMissionMeritBreakdown, CareerMissionResult } from './CareerMissionState'

/**
 * Player-facing wording of the mission result panel: one in-world verdict on what the battle meant for the town,
 * then a short merit line. Roman lines read like the legion's record; Viking ones are blunt. Exact merit parts stay
 * in one bracketed line instead of a ledger.
 */
type Stake = 'bandits' | 'outpost-hold' | 'outpost-assault' | 'field' | 'patrol' | 'sky-raid' | 'decapitation' | 'bridge' | 'town' | 'duel' | 'other'
type Lines = Readonly<Record<CharacterFaction, { readonly victory: string; readonly defeat: string }>>

const VERDICTS: Readonly<Record<Stake, Lines>> = {
  bandits: {
    roman: { victory: '盜匪營地清空了。商隊明天就能重新上路。', defeat: '盜匪還盤踞在營地裡。整頓好再去，軍團不會放過他們。' },
    viking: { victory: '營火踩熄了，賊也躺平了。農夫今晚睡得著。', defeat: '被一群賊趕回來？喝口水，回去把面子拿回來。' },
  },
  'outpost-hold': {
    roman: { victory: '前哨守住了。城鎮的眼睛仍然睜著。', defeat: '前哨失守。敵軍離城牆又近了一步。' },
    viking: { victory: '牆還站著，你也還站著。不錯。', defeat: '前哨丟了。下次站穩點，別讓他們爬上來。' },
  },
  'outpost-assault': {
    roman: { victory: '敵方前哨已拔除。他們少了一雙盯著我們的眼睛。', defeat: '敵方前哨仍在。整隊再攻。' },
    viking: { victory: '他們的前哨歸我們了。旗子換一面。', defeat: '牆沒爬上去？下次爬快一點。' },
  },
  field: {
    roman: { victory: '戰場歸我們所有。敵軍潰退，道路暢通。', defeat: '我們撤出了戰場。記下教訓，下次列陣更穩。' },
    viking: { victory: '他們跑了，我們站著。這就是戰場的規矩。', defeat: '被打退了。先舔傷口，下次衝得更狠。' },
  },
  patrol: {
    roman: { victory: '巡邏路線肅清。沿途村莊可以安心了。', defeat: '巡邏隊被擊退。這條路暫時不安全。' },
    viking: { victory: '路上的麻煩都清乾淨了。', defeat: '巡邏隊被打散了。把人找齊，再走一次。' },
  },
  'sky-raid': {
    roman: { victory: '空襲得手。敵城今晚會記得我們的巨鷹。', defeat: '空襲受挫。巨鷹先回巢，再擇時出擊。' },
    viking: { victory: '從天上砸下去，他們連頭都來不及抬。', defeat: '天上的仗沒打贏。讓鷹喘口氣，再飛一次。' },
  },
  decapitation: {
    roman: { victory: '敵方指揮官已倒下。群龍無首，敵軍不攻自亂。', defeat: '目標仍然活著。他會更加警覺。' },
    viking: { victory: '砍了他們的頭目。剩下的只是一群無頭蒼蠅。', defeat: '頭目還活著。下次直接衝到他面前。' },
  },
  bridge: {
    roman: { victory: '石橋守住了。敵騎沒能踏上北岸。', defeat: '石橋失守。敵騎已經渡河。' },
    viking: { victory: '橋上堆滿了他們的馬。沒一個過得來。', defeat: '橋讓他們過了。下次把橋堵死。' },
  },
  town: {
    roman: { victory: '城門守住了。居民可以回家了。', defeat: '城防被突破。這座城需要重新整頓。' },
    viking: { victory: '城還是我們的。今晚大廳要喝個痛快。', defeat: '他們衝進城了。這筆帳記著，遲早討回來。' },
  },
  duel: {
    roman: { victory: '漂亮的一戰。對手心服口服。', defeat: '輸了這場。回去練，下次再來。' },
    viking: { victory: '打得好！對手還躺在地上。', defeat: '被打趴了？爬起來，下次換他趴。' },
  },
  other: {
    roman: { victory: '任務完成。軍團記下了你的功勞。', defeat: '任務未能完成。整頓好再出發。' },
    viking: { victory: '活幹完了。幹得好。', defeat: '沒成。下次再來。' },
  },
}

function stakeOf(kind: CareerMissionKind | undefined, townDefense: boolean): Stake {
  if (townDefense) return 'town'
  switch (kind) {
    case 'bandit': case 'cavalry-sweep': return 'bandits'
    case 'veteran-outpost-defense': case 'captain-outpost-defense': case 'commander-outpost-last-stand': return 'outpost-hold'
    case 'veteran-outpost-assault': return 'outpost-assault'
    case 'veteran-field': case 'heavy-cavalry-field': case 'commander-iron-legion': case 'commander-six-feline-cavalry': case 'captain-eagle-battle': return 'field'
    case 'captain-patrol-command': return 'patrol'
    case 'commander-sky-raid': return 'sky-raid'
    case 'commander-decapitation': return 'decapitation'
    case 'commander-bridgehead-battle': return 'bridge'
    case 'commander-four-gate-defense': return 'town'
    case 'duel': return 'duel'
    default: return 'other'
  }
}

export function missionVerdict(faction: CharacterFaction, kind: CareerMissionKind | undefined, victory: boolean, townDefense = false): string {
  const lines = VERDICTS[stakeOf(kind, townDefense)][faction]
  return `「${victory ? lines.victory : lines.defeat}」`
}

type Stats = CareerMissionResult['stats']

/** One line of how the player fought. */
export function playerPerformanceLine(stats: Stats): string {
  return `擊倒 ${stats.kills} 人｜造成 ${Math.round(stats.damageDealt)} 傷害｜${stats.survived ? '撐到最後' : '中途倒下'}`
}

/** `軍功 +N` with its parts in one bracket; a zero gets a plain reason instead of a formula. */
export function meritLine(merit: CareerMissionMeritBreakdown, dealtDamage: boolean): string {
  if (merit.total === 0) return `軍功 +0\n${dealtDamage ? '（傷害還不夠換到軍功，下次多出點力。）' : '（這次沒有打到任務目標，所以沒有軍功。）'}`
  return `軍功 +${merit.total}\n（傷害 ${merit.damage}・擊倒 ${merit.kills}・任務 ${merit.contribution}）`
}

export const UNARMED_FOUL_LINE = '空手對決只能用拳頭，這場判負。'
