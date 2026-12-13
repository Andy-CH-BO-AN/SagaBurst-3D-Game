/**
 * ArmorDatabase.ts
 * Centralized definition for shields and armors.
 * Shield quality tiers 1–5; legendary shields share the T5 weapon color.
 */

export type ArmorType = 'shield'

export interface ArmorData {
  id: string
  name: string
  type: ArmorType
  tier: 1 | 2 | 3 | 4 | 5
  shieldImpactMax: number
  description: string
}

export const ARMORS: Record<string, ArmorData> = {
  byzantine_eagle_shield_t5: {
    id: 'byzantine_eagle_shield_t5', name: '深紅帝國鷹盾', type: 'shield', tier: 5,
    shieldImpactMax: 128,
    description: '深紅金鷹的帝國大盾，極其耐打（耐久 128）。',
  },
  roman_officer_shield_t4: {
    id: 'roman_officer_shield_t4', name: '星輝銀盾 Starlit Aegis', type: 'shield', tier: 4,
    shieldImpactMax: 48,
    description: '星輝銀木製成的盾，輕而堅韌（耐久 48）。',
  },
  viking_berserker_shield_t5: {
    id: 'viking_berserker_shield_t5', name: '戰貓怒嚎盾 Warcat Roarshield', type: 'shield', tier: 5,
    shieldImpactMax: 96,
    description: '畫著貓咪圖騰的戰貓圓盾，很耐打（耐久 96）。',
  },
  commander_shield_t5: {
    id: 'commander_shield_t5', name: '月桂聖壁 Laurelguard Aegis', type: 'shield', tier: 5,
    shieldImpactMax: 96,
    description: '精銳中的精銳才能拿的盾，很耐打（耐久 96）。',
  },
  centurion_aquila_shield_t4: {
    id: 'centurion_aquila_shield_t4', name: "百夫長鷹盾 Centurion's Aquila Shield", type: 'shield', tier: 4,
    shieldImpactMax: 48,
    description: '金鷹紋的弧形方盾，百夫長的榮耀（耐久 48）。',
  },
  viking_dragonward_shield_t4: {
    id: 'viking_dragonward_shield_t4', name: '雙龍鐵衛盾 Dragonward Shield', type: 'shield', tier: 4,
    shieldImpactMax: 48,
    description: '鐵緣包邊的雙龍紋圓盾（耐久 48）。',
  },
  paladin_shield_t4: {
    id: 'paladin_shield_t4', name: '誓約壁壘 Oathguard Shield', type: 'shield', tier: 4,
    shieldImpactMax: 48,
    description: '精銳戰士的制式盾牌（耐久 48）。',
  },
  // ── Roman Scutums ──
  scutum_t1: {
    id: 'scutum_t1',
    name: '木製方盾 Wooden Scutum',
    type: 'shield',
    tier: 1,
    shieldImpactMax: 7.5,
    description: '簡單的木製方盾，擋得住幾下。',
  },
  scutum_t2: {
    id: 'scutum_t2',
    name: '軍團方盾 Legionary Scutum',
    type: 'shield',
    tier: 2,
    shieldImpactMax: 15,
    description: '軍團制式方盾，可靠耐用。',
  },
  scutum_t3: {
    id: 'scutum_t3',
    name: "百夫長方盾 Centurion's Scutum",
    type: 'shield',
    tier: 3,
    shieldImpactMax: 30,
    description: '百夫長的方盾，厚實堅固。',
  },

  // ── Viking Round Shields ──
  round_shield_t1: {
    id: 'round_shield_t1',
    name: '木製圓盾 Wooden Round Shield',
    type: 'shield',
    tier: 1,
    shieldImpactMax: 5,
    description: '拼木板做的圓盾，擋得住幾下。',
  },
  round_shield_t2: {
    id: 'round_shield_t2',
    name: '鐵邊圓盾 Iron-Rimmed Round Shield',
    type: 'shield',
    tier: 2,
    shieldImpactMax: 10,
    description: '包著鐵環的圓盾，可靠耐用。',
  },
  round_shield_t3: {
    id: 'round_shield_t3',
    name: '近衛圓盾 Huscarl Round Shield',
    type: 'shield',
    tier: 3,
    shieldImpactMax: 20,
    description: '工匠精製的圓盾，厚實堅固。',
  },
}

export function getArmorTierColor(tier: 1 | 2 | 3 | 4): string {
  switch (tier) {
    case 4: return '#b27aff'
    case 3: return '#ffaa00'
    case 2: return '#00aaff'
    case 1: default: return '#cccccc'
  }
}
