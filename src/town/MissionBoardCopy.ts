import { COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS } from '../career/CommanderFourGateDefenseState'
import { COMMANDER_SKY_RAID_REQUIRED_KILLS } from '../career/CommanderMissionCatalog'

/**
 * Player-facing voice of the Sergeant's board: one in-world line on why the town needs this job, plus a
 * short goal. Exact counts, rules and timings stay in each catalog's `briefing` and are shown folded.
 */
export interface MissionBoardCopy {
  /** What the Sergeant says: the stake for the town, one or two sentences. */
  readonly hook: string
  /** Short goal, a few words. */
  readonly goal: string
}

const COPY: Readonly<Record<string, MissionBoardCopy>> = {
  // Recruit
  'career-cavalry-sweep': { hook: '商隊又在大道上被劫了。騎兵隊要出城掃一趟，你跟緊他們，看看真正的騎兵怎麼打仗。', goal: '跟隨騎兵隊清剿盜匪' },
  'recruit-bandits-01': { hook: '城外營火邊窩著幾個盜匪，農夫天黑後都不敢出門。帶上傢伙，讓他們知道這片地有人管。', goal: '端掉營火邊的盜匪' },
  'recruit-bandits-02': { hook: '盜匪越聚越多，已經開始搶運糧車了。隊長要帶一整隊人去拔掉營地，人手夠，就怕你跟不上。', goal: '隨隊長攻下盜匪營地' },
  'recruit-bandits-03': { hook: '探子回報，那群盜匪人比我們多。可要是再等下去，下一個遭殃的就是城外的村子。', goal: '以寡擊眾，攻破營地' },
  'recruit-bandits-04': { hook: '盜匪的老巢在林子最深處，人數是我們兩倍。拔掉它，這條商路才會太平。', goal: '突入盜匪老巢' },
  // Soldier
  'outpost-1': { hook: '前哨是城鎮的眼睛。它一瞎，敵人摸到城門我們才會知道。上去站牆，聽隊長的。', goal: '守住前哨' },
  'outpost-2': { hook: '前哨這幾天天天見血，敵人在試探我們的底線。補上去，別讓牆上有空位。', goal: '守住前哨' },
  'outpost-3': { hook: '這座前哨在最前面，敵軍主力會先撞上它。守住了，城裡的人今晚才睡得著。', goal: '守住前哨' },
  'outpost-relief': { hook: '前哨的狼煙點起來了，牆上的弟兄撐不了多久。上馬，五十騎一起衝過去解圍。', goal: '解救前哨，殲滅來敵' },
  'soldier-iron-encounter': { hook: '斥候看見一隊連馬都裹著鐵的重騎兵往這邊來。隊長要在半路攔住他們，絕不能讓他們碰到村子。', goal: '列陣迎擊重騎兵' },
  // Veteran
  'veteran-dread-outpost': { hook: '敵方最精銳的騎兵盯上了我們的前哨。援軍已經在路上，在他們趕到前，一步都別退。', goal: '擊退精銳騎兵，守住前哨' },
  'veteran-scout-hunters': { hook: '敵人的斥候在我們的地盤上畫地圖。把他們一個個找出來，別讓任何一張圖被帶回去。', goal: '殲滅敵方斥候' },
  'veteran-village-intercept': { hook: '一支敵軍正朝村子過去，村民來不及逃。在他們走到村口之前截住他們。', goal: '在村外截住敵軍' },
  'veteran-outpost-assault': { hook: '敵人在邊境蓋了座前哨，天天騷擾我們的商隊。這次換我們上門：破門，清乾淨。', goal: '攻破城門，殲滅守軍' },
  'veteran-spear-line-hunt': { hook: '敵方槍兵是騎兵的剋星。跟著弓騎兵去，別跟長槍硬碰，用箭把他們的陣拆散。', goal: '清剿敵方槍兵主力' },
  'veteran-tragedy-of-the-scouts': { hook: '偵察隊在敵境被發現了，敵城的騎兵全衝了出來。沒有援軍，沒有退路，活下來把情報帶回去。', goal: '被圍攻下撐過 2 分鐘' },
  'veteran-iron-tide': { hook: '上回那批鐵騎只是先鋒，這次來了一百騎。我們在拒馬後列好陣，等他們自己撞上來。', goal: '在拒馬後擊退重騎兵' },
  // Captain
  'captain-patrol-command': { hook: '這是你第一次帶隊。邊境不安分，帶巡邏隊出去，讓越界的人知道是誰在守這裡。', goal: '帶巡邏隊擊倒 30 名敵人' },
  'captain-cavalry-command': { hook: '還記得你當新兵時跟著騎兵出城嗎？這次換你帶隊，二十九騎聽你號令。', goal: '率騎兵隊清剿盜匪' },
  'captain-frontline-command': { hook: '前線營地是城鎮的盾。兩百多名敵軍正往那裡壓，援軍兩分鐘後才到。在那之前，你就是那裡的指揮官。', goal: '守住前線營地' },
  'captain-eagle-battle': { hook: '敵方巨鷹天天在城上盤旋，孩子們抬頭就哭。帶我們的鷹騎上去，把天空搶回來。', goal: '贏下 30 對 30 巨鷹空戰' },
  'captain-steel-avalanche': { hook: '敵人在平原上列好步兵陣，以為我們不敢碰。換你穿上重甲帶隊，什麼時候衝鋒，你說了算。', goal: '率重騎兵擊潰步兵陣' },
  // Commander
  'commander-sky-raid': { hook: '敵人以為高牆擋得住一切。帶鷹騎遊俠從天而降，讓他們知道牆擋不住天空。', goal: `空降敵城，擊倒 ${COMMANDER_SKY_RAID_REQUIRED_KILLS} 人` },
  'commander-operation-decapitation': { hook: '這場仗打太久了，城外的墳一天比一天多。殺進敵城，擊敗他們的指揮官，讓這一切結束。', goal: '擊敗敵方指揮官' },
  'commander-outpost-last-stand': { hook: '敵方騎兵傾巢而出，目標是我們的前哨。你只有一分鐘佈陣，之後就看刀劍了。', goal: '全殲來襲騎兵' },
  'commander-bridgehead-battle': { hook: '石橋是通往城鎮的必經之路。只要橋還在我們手上，敵人的騎兵再多，也只能一個一個過來。', goal: '守住石橋' },
  'commander-four-gate-defense': { hook: '攻城車已經推到南門外了。城裡有老人、孩子，還有你所有的弟兄。這座城，今天由你來守。', goal: `守住南門 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘` },
  'commander-six-feline-cavalry': { hook: '傳說中騎著巨貓的遊俠，現在聽你號令。對面是一整支戰馬騎兵，讓他們見識什麼叫獵食者。', goal: '擊敗戰馬騎兵團' },
  'commander-iron-legion': { hook: '敵人押上了最後的王牌：三百名全身鐵甲的重騎兵。贏下這一仗，就再沒人敢踏進這片土地。', goal: '擊敗鐵甲軍團' },
}

export function missionBoardCopy(id: string): MissionBoardCopy | null {
  return COPY[id] ?? null
}
