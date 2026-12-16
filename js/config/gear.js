// 装备、品质、职业与芯片强化配置
// 装备词条：小队战力（atk / hp / crit / loot）+ 反哺营地词条（campProd / offline / power）
// item.stats 存基础值；芯片强化（item.enh 0..10）通过 getItemStats 实时折算

export const QUALITIES = [
  { id: 0, name: '普通', short: '白', color: '#b9b3a3', mult: 1.0, dismantleChips: 1, dismantleParts: 0 },
  { id: 1, name: '精良', short: '绿', color: '#7ec850', mult: 1.6, dismantleChips: 2, dismantleParts: 0 },
  { id: 2, name: '稀有', short: '蓝', color: '#5aa7e8', mult: 2.5, dismantleChips: 4, dismantleParts: 1 },
  { id: 3, name: '史诗', short: '紫', color: '#b07cf0', mult: 3.9, dismantleChips: 7, dismantleParts: 2 },
  { id: 4, name: '传说', short: '金', color: '#f0b93d', mult: 6.0, dismantleChips: 12, dismantleParts: 4 },
];

export const SLOTS = ['weapon', 'armor', 'trinket', 'chip'];

export const SLOT_META = {
  weapon: { id: 'weapon', name: '武器', icon: '🗡️' },
  armor: { id: 'armor', name: '护甲', icon: '🛡️' },
  trinket: { id: 'trinket', name: '饰品', icon: '📿' },
  chip: { id: 'chip', name: '战术芯片', icon: '💠' },
};

// 每个区域层级（tier 1..6）对应的装备基底名
export const ITEM_BASE_NAMES = {
  weapon: ['锈蚀短刀', '钢管猎枪', '改装步枪', '磁轨弩', '等离子刃', '方舟脉冲枪'],
  armor: ['破布护甲', '废铁胸甲', '防弹背心', '复合装甲', '动力外骨骼', '方舟守护甲'],
  trinket: ['幸运弹壳', '战术目镜', '净水怀表', '辐光吊坠', '军用徽章', '方舟密钥'],
  chip: ['简易芯片', '猎手芯片', '鹰眼芯片', '狂战芯片', '幽灵芯片', '方舟核心'],
};

export const STAT_LABELS = {
  atk: { name: '攻击', fmt: 'flat' },
  hp: { name: '生命', fmt: 'flat' },
  crit: { name: '暴击', fmt: 'pct' },
  loot: { name: '掉落加成', fmt: 'pct' },
  campProd: { name: '营地产出', fmt: 'pct' },
  offline: { name: '离线效率', fmt: 'pct' },
  power: { name: '电力产出', fmt: 'pct' },
};

// 4 大职业
export const CLASSES = {
  ranger: {
    id: 'ranger', name: '废土游侠', short: '游侠', icon: '🔫',
    hp: 75, atk: 14, def: 2, crit: 0.12, loot: 0, heal: 0, taunt: 0,
    desc: '高攻高暴击，小队的核心输出。',
    weights: { atk: 6, hp: 0.3, crit: 30, loot: 0.5, campProd: 8, offline: 8, power: 4 },
  },
  tank: {
    id: 'tank', name: '重装护卫', short: '护卫', icon: '🛡️',
    hp: 150, atk: 6.5, def: 12, crit: 0.03, loot: 0, heal: 0, taunt: 0.6,
    desc: '高生命高防御，吸引敌方火力吸收伤害。',
    weights: { atk: 2.5, hp: 1.0, crit: 8, loot: 0.5, campProd: 8, offline: 8, power: 4 },
  },
  scavenger: {
    id: 'scavenger', name: '拾荒技师', short: '技师', icon: '🔧',
    hp: 85, atk: 7.5, def: 3.5, crit: 0.05, loot: 0.25, heal: 0, taunt: 0,
    desc: '被动提升废料、蓝图与稀有掉率（每名在场技师 +25% 掉落加成）。',
    weights: { atk: 4, hp: 0.35, crit: 10, loot: 16, campProd: 8, offline: 8, power: 4 },
  },
  medic: {
    id: 'medic', name: '战地医官', short: '医官', icon: '💉',
    hp: 80, atk: 5.5, def: 3, crit: 0.04, loot: 0, heal: 12, taunt: 0,
    desc: '每回合治疗生命最低的队友（治疗量随自身攻击成长），高难图与离线续航核心。',
    weights: { atk: 4, hp: 0.6, crit: 10, loot: 0.5, campProd: 8, offline: 8, power: 4 },
  },
};

export const CLASS_ORDER = ['ranger', 'tank', 'medic', 'scavenger'];
export const CLASS_LIST = CLASS_ORDER.map(id => CLASSES[id]);

export const ENHANCE_MAX = 10;
export const ENHANCE_STEP = 0.08; // 每 +1 芯片基础属性 +8%（受科技「强化工艺」加成）

// 品质掉率幸运系数：每 +1 幸运让权重向高品质偏移
export function luckShift(weights, luck) {
  if (!luck || luck <= 0) return weights.slice();
  const out = weights.slice();
  const factor = 1 + luck;
  out[3] = out[3] * factor;
  out[4] = out[4] * factor * factor;
  out[2] = out[2] * Math.sqrt(factor);
  if (out[4] > 0) out[4] *= 1.1;
  return out;
}

// 装备指定部位的基底名
export function itemBaseName(slot, tier) {
  const arr = ITEM_BASE_NAMES[slot];
  return arr[Math.min(arr.length, Math.max(1, tier)) - 1];
}

export function itemName(item) {
  const q = QUALITIES[item.quality] || QUALITIES[0];
  const enh = item.slot === 'chip' && item.enh > 0 ? ` +${item.enh}` : '';
  return `${q.name}·${itemBaseName(item.slot, item.tier)}${enh}`;
}

// 芯片强化倍率
export function enhanceMultiplier(item, enhancePowerMult = 1) {
  if (!item || item.slot !== 'chip' || !item.enh) return 1;
  return 1 + ENHANCE_STEP * item.enh * enhancePowerMult;
}

// 返回折算强化后的属性副本
export function getItemStats(item, enhancePowerMult = 1) {
  if (!item) return {};
  const mult = enhanceMultiplier(item, enhancePowerMult);
  if (mult === 1) return { ...item.stats };
  const out = {};
  for (const k of Object.keys(item.stats)) {
    out[k] = k === 'crit' || k === 'loot' || k === 'campProd' || k === 'offline' || k === 'power'
      ? +(item.stats[k] * mult).toFixed(4)
      : Math.round(item.stats[k] * mult);
  }
  return out;
}

// 按职业权重评估一件装备对某职业的分数
export function itemScore(item, clsId, enhancePowerMult = 1) {
  if (!item) return 0;
  const stats = getItemStats(item, enhancePowerMult);
  const w = (CLASSES[clsId] || CLASSES.ranger).weights;
  let s = 0;
  for (const k of Object.keys(stats)) s += (stats[k] || 0) * (w[k] || 0);
  return s;
}

// 芯片强化费用（+enh → +enh+1）：随品质、层级、当前强化等级指数增长
export function chipEnhanceCost(item, costMult = 1) {
  const base = (2 + 2 * item.quality) * (1 + 0.3 * (item.tier - 1));
  return Math.max(1, Math.ceil(base * Math.pow(1.38, item.enh) * costMult));
}

// 分解产出
export function dismantleYield(item, yieldMult = 1) {
  const q = QUALITIES[item.quality] || QUALITIES[0];
  const tierFactor = 1 + 0.35 * (item.tier - 1) + 0.25 * (item.enh || 0);
  const chips = Math.max(1, Math.round(q.dismantleChips * tierFactor * yieldMult));
  const parts = Math.round(q.dismantleParts * tierFactor * yieldMult);
  return { chips, parts };
}
