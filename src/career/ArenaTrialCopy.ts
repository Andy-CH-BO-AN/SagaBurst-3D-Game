import type { CharacterFaction } from '../world/CharacterVisuals'

/**
 * In-world wording for the Arena Squad Trial outside the Sergeant's board: the veterans' first invitation and
 * the Sergeant's verdict on the result panel. Roman lines read like the legion's roster; Viking ones needle.
 */
export const ARENA_SPAR_INVITATION: Readonly<Record<CharacterFaction, string>> = {
  roman: '剛才打得不錯。幾位老兵說，新兵光會打仗還不夠，得學會協同作戰。去競技場，讓他們看看你們怎麼配合。',
  viking: '打得還行。那幾個老兵在笑新兵只會各打各的。去競技場，把他們的嘴打歪。',
}

export function arenaSparInvitationFacts(friendly: number, enemy: number): string {
  return `你和 ${friendly - 1} 名新兵同袍，對上 ${enemy} 名老兵，全員步戰。你倒下也能觀戰，全隊倒下才算輸。\n首場獎勵：勝利 +1,000 軍功，輸了也有 +100。`
}

export function arenaTrialVerdict(faction: CharacterFaction, outcome: 'victory' | 'defeat' | 'timeout'): string {
  const lines = {
    roman: {
      victory: '漂亮。這才是軍團該有的樣子。',
      defeat: '輸了不丟人，散了陣才丟人。回去再練。',
      timeout: '時間到了還分不出勝負。戰場上可沒人等你們。',
    },
    viking: {
      victory: '哈！看到他們的臉了嗎？今晚的酒你們請。',
      defeat: '被打趴了？很好，記住這種感覺，下次換他們趴。',
      timeout: '磨了這麼久還沒打完？觀眾都睡著了。',
    },
  } as const
  return `「${lines[faction][outcome]}」`
}
