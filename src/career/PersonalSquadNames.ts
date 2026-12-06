/**
 * PersonalSquadNames.ts
 * A private soldier's name, derived from the member's stable id.
 *
 * Nothing is stored: the same id always yields the same name, so existing rosters gain names
 * without a save-format change, and a member's name ends with the member.
 */
import type { CharacterFaction } from '../world/CharacterVisuals'

const ROMAN_GIVEN = ['盧修斯', '馬庫斯', '蓋烏斯', '提圖斯', '昆圖斯', '奧盧斯', '塞克斯圖斯', '格奈烏斯', '普布利烏斯', '狄修斯', '阿皮烏斯', '斯普里烏斯', '維比烏斯', '曼尼烏斯', '塞爾維烏斯', '努美里烏斯']
const ROMAN_FAMILY = ['維魯斯', '卡西烏斯', '瓦萊里烏斯', '克勞狄烏斯', '法比烏斯', '塞維魯斯', '馬克西穆斯', '魯弗斯', '弗拉維烏斯', '安東尼烏斯', '科爾內利烏斯', '尤尼烏斯', '奧克塔維烏斯', '多米提烏斯', '利基尼烏斯', '波斯圖米烏斯']
const NORSE_GIVEN = ['比約恩', '哈拉爾', '烏爾夫', '索爾斯坦', '埃里克', '古納爾', '斯溫', '哈康', '雷夫', '托爾芬', '阿恩', '西格德', '斯坦', '奧拉夫', '赫羅爾夫', '凱蒂爾']
const NORSE_LINE = ['哈拉爾松', '埃里克松', '古納爾松', '斯溫松', '托爾松', '奧拉夫松', '西格德松', '布蘭德松', '霍格松', '凱蒂爾松', '阿恩松', '鐵臂', '紅鬍', '獨眼', '碎盾', '狼皮']

function hash(id: string): number {
  let value = 2166136261
  for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619)
  return value >>> 0
}

export function personalSquadMemberName(id: string, faction: CharacterFaction): string {
  const value = hash(id)
  const [given, family] = faction === 'viking' ? [NORSE_GIVEN, NORSE_LINE] : [ROMAN_GIVEN, ROMAN_FAMILY]
  return `${given[value % given.length]}・${family[(value >>> 8) % family.length]}`
}
