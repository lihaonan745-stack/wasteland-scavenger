// 6 大废土区域 × 每区 10 层 + 第 10 层区域 BOSS
// 敌人数值 = baseHp/baseAtk × (1 + floorGrowth*(floor-1))；第 10 层为单只 BOSS，再乘 bossHpMult / bossAtkMult
// loot 为每次击杀的基础掉落区间（掉落量再乘 掉落数量倍率）；dropChance 为基础装备掉率；qualityWeights 为 5 品质权重 [白,绿,蓝,紫,金]

export const ZONES = [
  {
    id: 'store', name: '荒废便利店', icon: '🏪', tier: 1,
    desc: '货架早被搬空，冷柜后的阴影里仍有行尸在拖着脚步游荡；收银台后总还藏着点东西。',
    enemies: [
      { name: '游荡行尸', icon: '🧟' },
      { name: '腐朽店员尸', icon: '🧟‍♂️' },
      { name: '饥饿流浪尸', icon: '🧟‍♀️' },
      { name: '冷柜腐尸', icon: '🧟' },
    ],
    boss: { name: '铁皮暴走尸', icon: '👹' },
    baseHp: 46, baseAtk: 2.3, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 5.0, bossAtkMult: 1.7,
    loot: { scrap: [1.5, 3.0], food: [0, 1], water: [0, 1], power: [0, 0], parts: [0, 0], data: [0, 0], chips: [0, 0] },
    dropChance: 0.10, qualityWeights: [65, 25, 10, 0, 0],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '开局即可探索',
  },
  {
    id: 'subway', name: '塌方地铁站', icon: '🚇', tier: 2,
    desc: '黑暗的站台深处传来金属摩擦与嘶吼声，感染者在隧道里爬行游荡；这里散落着旧时代的精密零件，绿装掉率明显提升。',
    enemies: [
      { name: '隧道爬行尸', icon: '🧟' },
      { name: '地铁巡检尸', icon: '🧟‍♂️' },
      { name: '盲眼听声尸', icon: '🧟‍♀️' },
      { name: '铁轨拖行尸', icon: '🧟' },
    ],
    boss: { name: '列车重装尸', icon: '👹' },
    baseHp: 320, baseAtk: 6.5, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 5.0, bossAtkMult: 1.75,
    loot: { scrap: [3, 5], food: [0, 1], water: [0, 1], power: [0, 0], parts: [0.2, 0.5], data: [0, 0], chips: [0, 0] },
    dropChance: 0.11, qualityWeights: [40, 42, 17, 1, 0],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '击败荒废便利店 BOSS 后解锁',
  },
  {
    id: 'hospital', name: '静默中心医院', icon: '🏥', tier: 3,
    desc: '消毒水味早已散尽，走廊里回荡着病号服感染者的呻吟；药房终端里仍存着完整的医疗与科研数据。',
    enemies: [
      { name: '病号服感染者', icon: '🧟' },
      { name: '防化服行尸', icon: '🧟‍♂️' },
      { name: '焦躁狂奔尸', icon: '🧟‍♀️' },
      { name: '走廊游荡尸', icon: '🧟' },
    ],
    boss: { name: '畸变医护暴君', icon: '💀' },
    baseHp: 2000, baseAtk: 10, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 5.5, bossAtkMult: 1.8,
    loot: { scrap: [5, 9], food: [0, 0], water: [0, 0], power: [0, 0], parts: [0.5, 1.2], data: [0.3, 0.9], chips: [0, 0] },
    dropChance: 0.12, qualityWeights: [22, 38, 35, 5, 0],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '击败塌方地铁站 BOSS 后解锁（第 3 名队员随 T1 通关加入）',
  },
  {
    id: 'industrial', name: '锈蚀工业区', icon: '🏭', tier: 4,
    desc: '高耸的冷却塔下，流水线仍在空转，工装丧尸在炉火旁游荡。这里的电力与高阶零件足以武装一整支小队。',
    enemies: [
      { name: '焊工铁盔尸', icon: '🧟‍♂️' },
      { name: '酸液工装尸', icon: '🧟' },
      { name: '重型搬运尸', icon: '🧟‍♀️' },
      { name: '管道爬行尸', icon: '🧟' },
    ],
    boss: { name: '熔炉巨尸', icon: '🌋' },
    baseHp: 8200, baseAtk: 38, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 5.5, bossAtkMult: 1.85,
    loot: { scrap: [10, 16], food: [0, 0], water: [0, 0], power: [2, 5], parts: [1, 2.2], data: [0.8, 1.6], chips: [0.1, 0.4] },
    dropChance: 0.13, qualityWeights: [6, 24, 48, 22, 0],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '击败静默中心医院 BOSS 后解锁',
  },
  {
    id: 'military', name: '辐射军事基地', icon: '🪖', tier: 5,
    desc: '铁丝网内停着废弃的装甲车与弹药箱，防暴警尸和防弹尸在营区间游荡；紫色史诗装备与高阶芯片散落其间。',
    enemies: [
      { name: '防暴警丧尸', icon: '🧟' },
      { name: '战术防弹尸', icon: '🧟‍♂️' },
      { name: '辐射猎杀尸', icon: '🧟‍♀️' },
      { name: '哨塔游荡尸', icon: '🧟' },
    ],
    boss: { name: '装甲尸王', icon: '🎖️' },
    baseHp: 28000, baseAtk: 100, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 6.0, bossAtkMult: 1.9,
    loot: { scrap: [18, 30], food: [0, 0], water: [0, 0], power: [4, 8], parts: [2, 4], data: [1.5, 3], chips: [0.4, 1.2] },
    dropChance: 0.14, qualityWeights: [0, 6, 30, 48, 16],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '击败锈蚀工业区 BOSS 后解锁',
  },
  {
    id: 'vault', name: '0 号避难所深层', icon: '🛡️', tier: 6,
    desc: '最深处的休眠舱仍在闪烁，变异体在低温雾气中潜伏嘶吼。传说装备与方舟蓝图沉睡于此，这是长线终局前的最后一道门。',
    enemies: [
      { name: '变异潜行尸', icon: '🧟' },
      { name: '深层狂暴尸', icon: '🧟‍♂️' },
      { name: '重甲禁卫尸', icon: '🧟‍♀️' },
      { name: '休眠舱腐尸', icon: '🧟' },
    ],
    boss: { name: '零号母体暴君', icon: '👁️' },
    baseHp: 125000, baseAtk: 520, floorHpGrowth: 0.20, floorAtkGrowth: 0.16,
    bossHpMult: 6.5, bossAtkMult: 2.0,
    loot: { scrap: [32, 52], food: [0, 0], water: [0, 0], power: [7, 13], parts: [3.5, 7], data: [2.5, 5], chips: [1, 2.5] },
    dropChance: 0.15, qualityWeights: [0, 0, 12, 46, 42],
    bossLootMult: 5, bossDropChance: 1.0,
    unlockText: '击败辐射军事基地 BOSS 后解锁',
  },
];

export const ZONE_MAP = Object.fromEntries(ZONES.map((z, i) => [z.id, { ...z, index: i }]));

// 每层敌人数量：1~3 层 2 个，4~7 层 3 个，8~9 层 4 个，10 层 BOSS 单挑
export function enemyCountForFloor(floor) {
  if (floor >= 10) return 1;
  if (floor >= 8) return 4;
  if (floor >= 4) return 3;
  return 2;
}

// 计算某区域某层单个敌人的原始数值
export function getEnemyTemplate(zoneIdx, floor) {
  const z = ZONES[zoneIdx];
  const isBoss = floor >= 10;
  const f = Math.min(10, Math.max(1, Math.floor(floor)));
  const hpMul = 1 + z.floorHpGrowth * (f - 1);
  const atkMul = 1 + z.floorAtkGrowth * (f - 1);
  const hp = Math.round(z.baseHp * hpMul * (isBoss ? z.bossHpMult : 1));
  const atk = +(z.baseAtk * atkMul * (isBoss ? z.bossAtkMult : 1)).toFixed(1);
  return { hp, atk, isBoss, count: isBoss ? 1 : enemyCountForFloor(f) };
}

// 轮次 / 搜索 / 休整的基准时长（秒）
export const COMBAT_TIMING = {
  roundSec: 1,
  searchSec: 4,
  restSec: 10,
  restPenaltySec: 20, // 补给降效时休整翻倍
  reviveHpPct: 0.3, // 胜利后倒地队员以 30% 生命复起
  winHealPct: 0.2, // 每场胜利后存活队员恢复 20% 最大生命
  frontTravelSec: 4,
};
