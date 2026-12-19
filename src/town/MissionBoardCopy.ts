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

type Faction = 'roman' | 'viking'
interface Entry { readonly roman: string; readonly viking: string; readonly goal: string }

/** Roman Sergeant speaks like the legion's duty roster; the Viking one is blunt and needling. Same stakes, same goal. */
const COPY: Readonly<Record<string, Entry>> = {
  // Recruit
  'career-cavalry-sweep': { goal: '跟隨騎兵隊清剿盜匪',
    roman: '商隊又在大道上遭劫。騎兵隊奉命出城清剿，你隨隊行動，好好看清騎兵如何作戰。',
    viking: '商隊又被搶了。騎兵要出去砍人，你跟緊點，別連馬屁股都追不上。' },
  'recruit-bandits-01': { goal: '端掉營火邊的盜匪',
    roman: '城外營火邊聚著幾名盜匪，農民入夜後不敢出門。去讓他們明白，這片土地受軍團保護。',
    viking: '幾個盜匪在城外烤火，烤的還是我們農夫的羊。去把火踩熄，順便把人也踩了。' },
  'recruit-bandits-02': { goal: '隨隊長攻下盜匪營地',
    roman: '盜匪聚眾日多，已開始劫掠運糧車。隊長將率整隊拔除營地，人手充足，就看你跟不跟得上。',
    viking: '盜匪越養越肥，連運糧車都敢搶。隊長帶一整隊去拆營，人很夠，就怕你拖後腿。' },
  'recruit-bandits-03': { goal: '以寡擊眾，攻破營地',
    roman: '斥候回報，盜匪人數多於我方。若再坐視，下一個受害的就是城外村莊。',
    viking: '他們人比我們多。所以呢？等他們再多一倍，去搶村子，你再來後悔？' },
  'recruit-bandits-04': { goal: '突入盜匪老巢',
    roman: '盜匪巢穴位於林地深處，兵力是我方兩倍。拔除此地，商路方能恢復安寧。',
    viking: '老巢在林子最深處，人是我們兩倍。很好，砍起來比較不會無聊。' },
  // Soldier
  'outpost-1': { goal: '守住前哨',
    roman: '前哨是城鎮的眼睛。它若失明，敵軍兵臨城下我們才會察覺。上牆值勤，服從隊長號令。',
    viking: '前哨站缺人，恭喜你。去最冷的牆上站著，眼睛睜大，敵人來了別第一個尖叫。' },
  'outpost-2': { goal: '守住前哨',
    roman: '前哨連日交戰，敵軍正在試探我們的防線。補上缺口，牆上不得有空位。',
    viking: '前哨天天見血，敵人在看我們會不會先跑。你補上去，別讓他們笑。' },
  'outpost-3': { goal: '守住前哨',
    roman: '這座前哨位於最前線，敵軍主力將首先撞上它。守住它，城中百姓今夜才能安眠。',
    viking: '最前面那座前哨，敵人大軍會先撞上去。守住了，城裡那些人今晚才睡得著；守不住，你也不用睡了。' },
  'outpost-relief': { goal: '解救前哨，殲滅來敵',
    roman: '前哨已點起狼煙，牆上的同袍撐不了多久。上馬，五十騎隨我解圍。',
    viking: '前哨在冒煙，裡面的人快撐不住了。上馬，五十騎衝過去，晚到的人自己去跟他們的寡婦解釋。' },
  'soldier-iron-encounter': { goal: '列陣迎擊重騎兵',
    roman: '斥候發現一隊人馬俱甲的重騎兵正朝此處推進。隊長將於半途列陣攔截，絕不能讓他們接近村莊。',
    viking: '一隊連馬都裹著鐵的傢伙往這邊來了。你那身破甲擋不住他們，所以，站好陣，聽隊長的。' },
  // Veteran
  'veteran-dread-outpost': { goal: '擊退精銳騎兵，守住前哨',
    roman: '敵軍最精銳的騎兵盯上了我們的前哨。援軍已在途中，在他們抵達前，不許後退一步。',
    viking: '對面最兇的騎兵盯上前哨了。援軍在路上，在那之前你要是退一步，我親自把你踢回去。' },
  'veteran-scout-hunters': { goal: '殲滅敵方斥候',
    roman: '敵軍斥候正在我們的領地上繪製地圖。逐一找出他們，不許任何一份情報被帶回去。',
    viking: '有一群老鼠在我們地盤上畫地圖。把他們找出來，一張圖都別讓他們帶回家。' },
  'veteran-village-intercept': { goal: '在村外截住敵軍',
    roman: '一支敵軍正朝村莊推進，村民來不及撤離。務必在他們抵達村口前完成截擊。',
    viking: '敵人往村子去了，村民跑不掉。你跑得掉，但你不准跑。去村外把他們攔下來。' },
  'veteran-outpost-assault': { goal: '攻破城門，殲滅守軍',
    roman: '敵軍在邊境築起前哨，持續襲擾我方商隊。這一次由我們進攻：破門，肅清。',
    viking: '他們在我們家門口蓋了座前哨，天天來搶商隊。今天換我們上門，敲門不用太客氣。' },
  'veteran-spear-line-hunt': { goal: '清剿敵方槍兵主力',
    roman: '敵方槍兵是騎兵的剋星。隨弓騎兵出擊，切勿正面衝陣，以箭矢瓦解他們的陣線。',
    viking: '長槍兵專門串騎兵。所以別傻傻衝過去當烤肉，跟著弓騎兵，用箭把他們拆散。' },
  'veteran-tragedy-of-the-scouts': { goal: '被圍攻下撐過 2 分鐘',
    roman: '偵察隊在敵境暴露，敵城騎兵傾巢而出。沒有援軍，沒有退路。活下來，把情報帶回去。',
    viking: '偵察隊被發現了，整座城的騎兵都衝出來了。沒援軍，沒退路，哈。活下來，回來請我喝酒。' },
  'veteran-iron-tide': { goal: '在拒馬後擊退重騎兵',
    roman: '上回那批鐵騎只是先鋒，此次來了一百騎。我們在拒馬後列陣，讓他們自己撞上來。',
    viking: '上次那些鐵罐頭只是先鋒，這次來了一百個。躲在拒馬後面，等他們自己撞上來，很好笑的。' },
  // Captain
  'captain-patrol-command': { goal: '帶巡邏隊擊倒 30 名敵人',
    roman: '這是你首次帶隊。邊境不寧，率巡邏隊出巡，讓越界者明白是誰在守衛此地。',
    viking: '第一次帶隊？別緊張，他們死了也是算你的。帶巡邏隊出去，讓越界的傢伙知道這裡誰說了算。' },
  'captain-cavalry-command': { goal: '率騎兵隊清剿盜匪',
    roman: '還記得你當新兵時隨騎兵出城嗎？這一次由你領軍，二十九騎聽你號令。',
    viking: '記得你當菜兵時在騎兵後面吃土嗎？這次換你帶頭，讓二十九個人吃你的土。' },
  'captain-frontline-command': { goal: '守住前線營地',
    roman: '前線營地是城鎮的盾。兩百餘名敵軍正向營地壓進，援軍兩分鐘後方到。在此之前，你就是那裡的指揮官。',
    viking: '兩百多個敵人往前線營地壓過去，援軍兩分鐘後才到。這兩分鐘你最大，別浪費。' },
  'captain-eagle-battle': { goal: '贏下 30 對 30 巨鷹空戰',
    roman: '敵方巨鷹每日盤旋於城上，百姓仰頭便心生恐懼。率我方鷹騎升空，奪回天空。',
    viking: '敵人的大鳥天天在我們頭上拉屎。帶我們的鷹上去，把天空搶回來，順便報仇。' },
  'captain-steel-avalanche': { goal: '率重騎兵擊潰步兵陣',
    roman: '敵軍已在平原上列好步兵陣，以為我們不敢進攻。換你身披重甲率隊，何時衝鋒，由你決定。',
    viking: '對面排好步兵陣，賭我們不敢衝。穿上重甲，帶隊去讓他們輸掉這一把。什麼時候衝，你說了算。' },
  // Commander
  'commander-sky-raid': { goal: `空降敵城，擊倒 ${COMMANDER_SKY_RAID_REQUIRED_KILLS} 人`,
    roman: '敵人以為高牆能擋住一切。率鷹騎遊俠自天而降，讓他們明白城牆擋不住天空。',
    viking: '他們以為牆蓋高一點就安全了。帶鷹騎從天上掉下去，看看他們的臉。' },
  'commander-operation-decapitation': { goal: '擊敗敵方指揮官',
    roman: '這場戰爭已持續太久，城外的墳塚一日多過一日。攻入敵城，擊敗敵方指揮官，終結這一切。',
    viking: '這場仗拖太久了，墳都快挖不完。殺進他們的城，把他們的頭頭砍了，大家就能回家喝酒。' },
  'commander-outpost-last-stand': { goal: '全殲來襲騎兵',
    roman: '敵方騎兵傾巢而出，目標正是我們的前哨。你只有一分鐘部署，此後便由刀劍決定。',
    viking: '敵人的騎兵全出來了，直奔前哨。你有一分鐘排陣，之後就靠斧頭說話。' },
  'commander-bridgehead-battle': { goal: '守住石橋',
    roman: '石橋是通往城鎮的必經之路。只要橋仍在我們手中，敵軍騎兵再多，也只能一個接一個過來。',
    viking: '那座橋是唯一的路。橋窄得像你的腦袋，所以他們騎兵再多，也只能排隊過來給你砍。' },
  'commander-four-gate-defense': { goal: `守住南門 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘`,
    roman: '攻城車已推進至南門外。城中有老人、孩童，還有你所有的同袍。這座城，今日由你來守。',
    viking: '攻城車已經頂到南門了。城裡有老人、小鬼，還有那群愛喝酒的笨蛋。這座城今天歸你守，別搞砸。' },
  'commander-full-siege': { goal: `守住四座城門 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘`,
    roman: '斥候回報，四座城門外都出現了攻城車。敵軍不再只攻一處，而是要一口氣吞下整座城。四面城牆，同時交付給你。',
    viking: '四座城門外都有攻城車，他們這次是要整座城一口吞掉。四面牆都歸你顧，哪一面破了都算你的。' },
  'soldier-four-gate-defense': { goal: '命中 10 箭 / 造成 500 傷害 / 擊殺 2 人（任一達成）',
    roman: '南門大戰將至，後方遠程防線正缺人手。挑一支弓兵或遠程部隊報到，站穩位置把箭雨傾瀉下去。',
    viking: '南門快開打了，後排弓兵還缺人。挑一隊站好位置放箭，別手軟。' },
  'veteran-four-gate-defense': { goal: '命中 20 箭 / 造成 1,500 傷害 / 擊殺 5 人（任一達成）',
    roman: '攻城車與敵方重騎兵正逼近南門。只有老兵扛得住接牆口、拒馬陣與機動反擊，選一支前線部隊頂上去。',
    viking: '攻城車跟鐵甲騎兵要撞門了，前線可不是菜鳥待的地方。挑一支硬仗部隊，去把他們擋在門外。' },
  'captain-four-gate-defense': { goal: '擊殺 50 人 / 擊殺 20 騎兵 / 造成 30,000 傷害（任一達成）',
    roman: '全城九支部隊已在南門各就各位。身為隊長，你可以挑選其中一支部隊親自指揮，並攜私兵協同死守。',
    viking: '九支守城部隊都在南門排好了。你是隊長，挑一隊自己帶，順便把私兵叫出來，守不住就別回來喝酒。' },
  'commander-six-feline-cavalry': { goal: '擊敗戰馬騎兵團',
    roman: '傳說中騎乘巨貓的遊俠，如今聽你號令。對面是一整支戰馬騎兵，讓他們見識何謂獵食者。',
    viking: '騎大貓的那群瘋子現在聽你的。對面騎的是馬，嗯，貓吃什麼你知道吧？' },
  // Arena Squad Trials (same-culture skirmish, nobody really dies)
  'arena-trial-1': { goal: '結成龜甲陣，擊敗老兵隊',
    roman: '對面是一隊資歷比你們深的士兵，個個比你們老練。結好龜甲陣，讓他們看看新兵也懂得並肩作戰。',
    viking: '對面那群老油條以為新兵只會亂跑。躲進盾牆一起往前推，推到他們閉嘴為止。' },
  'arena-trial-2': { goal: '守住陣型，擊敗精兵',
    roman: '這回的對手人數較少，但每一個都更難纏。陣型不散，便不會輸。',
    viking: '對面人比較少，可是每個都比你們兇。誰先脫隊，誰就先躺。' },
  'arena-trial-3': { goal: '以少勝多',
    roman: '這次輪到你們以寡敵眾。二十名士兵圍攻十二名老兵，讓他們見識經驗的分量。',
    viking: '這次你們人少。二十個嫩傢伙想圍你們，讓他們知道老兵為什麼叫老兵。' },
  'arena-trial-4': { goal: '擊敗十名精銳劍士',
    roman: '十名最精銳的劍士在場上等你。他們人少，但一人可抵三人。以長矛與弓箭牽制，別讓他們近身。',
    viking: '對面只有十個人，可每個都是怪物。用長矛和弓箭慢慢磨，誰想跟他們硬拚，我就幫誰收屍。' },
  'arena-trial-5': { goal: '八人結陣，擊敗二十人',
    roman: '這一場，你與最精銳的七人對抗一整隊隊長級戰士。結陣前進，證明少數精兵能壓倒人海。',
    viking: '你帶七個最狠的傢伙，對上二十個隊長。盾牆往前推，讓整個競技場都記得今天。' },
  'commander-iron-legion': { goal: '擊敗鐵甲軍團',
    roman: '敵人押上了最後的王牌：三百名全身鐵甲的重騎兵。贏下此役，再無人敢踏足這片土地。',
    viking: '他們把最後的家當都押上了：三百個鐵罐頭。贏了這一仗，以後沒人敢來敲我們的門。' },
}

export function missionBoardCopy(id: string, faction: Faction): MissionBoardCopy | null {
  const entry = COPY[id]
  return entry ? { hook: entry[faction], goal: entry.goal } : null
}

/** Closing line under the Recruit page. */
export const RECRUIT_BOARD_OUTRO: Readonly<Record<Faction, string>> = {
  roman: '「城外不太平，先從剿匪練起。待你晉升，軍團自有更要緊的任務交付給你。」',
  viking: '「先去砍砍盜匪，練練手。等你升了軍階，我再給你點真正會死人的差事。」',
}

/** Intro above the Arena Squad Trial tiers; rules sentence follows it. */
export const ARENA_TRIAL_INTRO: Readonly<Record<Faction, string>> = {
  roman: '「會作戰，不等於會協同作戰。上競技場與同袍演練，倒下只是退場，不會真的傷亡。」',
  viking: '「會砍人不代表會一起砍人。去競技場跟自己人打一場，倒下的只是丟臉，不會真的死。」',
}
