// 大迁徙（Prestige）与车队天赋树配置

// 周目递增的迁徙门槛（prestigeCount 为 0 基轮次：第 1 轮 0 / 第 2 轮 1 / 第 3 轮 2 / 第 4 轮起 3+）
// 保留「本轮累计获得废料 ≥ 30,000」不变量；第 4 轮及以上均为 T6 + 18 科技 + 方舟 Lv1
export const PRESTIGE_SCRAP_REQ = 30000;
export const PRESTIGE_ROUND_REQS = [
  { zonesCleared: 3, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 12, arkLevel: 1 }, // 第 1 轮：通关 T3 静默中心医院
  { zonesCleared: 4, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 15, arkLevel: 1 }, // 第 2 轮：通关 T4 锈蚀工业区
  { zonesCleared: 5, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 17, arkLevel: 1 }, // 第 3 轮：通关 T5 辐射军事基地
  { zonesCleared: 6, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 18, arkLevel: 1 }, // 第 4 轮起：通关 T6 0 号避难所深层
];

// 兼容旧引用：PRESTIGE_REQ 指向第 1 轮门槛
export const PRESTIGE_REQ = PRESTIGE_ROUND_REQS[0];

// 按当前周目返回本轮大迁徙门槛（纯函数）
export function getPrestigeReq(state) {
  const roundIdx = Math.max(0, Math.floor(Number(state && state.prestigeCount) || 0));
  return PRESTIGE_ROUND_REQS[Math.min(PRESTIGE_ROUND_REQS.length - 1, roundIdx)];
}

// 首次突破 T4 / T5 / T6（一次性、跨存档永久只发一次）奖励辐尘
export const FRONTIER_BONUS = { 4: 6, 5: 10, 6: 16 };

// v4.3 辐尘全局平滑递减曲线：
// 前 50 尘每点 +2.5%（50 尘 bonus=1.25，总倍率 ×2.25）；超过 50 尘部分改为 +0.18 × sqrt(超出值)
// 抑制 7 天高周目滚崩，同时保留前 3 轮强烈变强感。
export const DUST_EARLY_PER_POINT = 0.025;
export const DUST_EARLY_CAP = 50;
export const DUST_LATE_SQRT_COEF = 0.18;
export function dustBonusFromTotal(totalDust) {
  const d = Math.max(0, Number(totalDust) || 0);
  const early = Math.min(d, DUST_EARLY_CAP) * DUST_EARLY_PER_POINT;
  const over = Math.max(0, d - DUST_EARLY_CAP);
  return early + DUST_LATE_SQRT_COEF * Math.sqrt(over);
}
export const DUST_FORMULA_TEXT = '全局加成 = min(历史辐尘,50)×2.5% + 0.18×√(max(0,历史辐尘-50))';

export const DUST_BASE = 3;
export const DUST_PER_ZONE = 1.5;
export const DUST_PER_ARK = 1.5;
export const DUST_TECH_DIVISOR = 4; // 每 4 项已研究科技 +1 辐尘
export const DUST_MAX_TECH_BONUS = 6;
export const DUST_ARK_MULT = 0.15;

export const DUST_FORMULA_TEXT_LEGACY = '辐尘 = floor((3 + 1.5×已通关区域数 + 1.5×方舟等级 + min(6, floor(已研究科技/4))) × (1 + 15%×方舟等级))';

// 车队天赋树（10 个），消耗辐尘解锁 / 升级，永久保留
export const TALENTS = [
  {
    id: 'ember', name: '余烬火种', icon: '🔥', maxLv: 2, costs: [4, 8],
    desc: (lv) => `迁徙后开局赠送温室菜棚 / 深井水站 / 废料拆解场 Lv${lv}，以及 ${120 * lv} 食物、${100 * lv} 净水、${60 * lv} 废料。`,
  },
  {
    id: 'prodMaster', name: '拾荒教条', icon: '📜', maxLv: 3, costs: [2, 4, 6],
    desc: (lv) => `全局营地与小队产出 +${12 * lv}%（每级 +12%）。`,
  },
  {
    id: 'discount', name: '铁皮算盘', icon: '🧮', maxLv: 3, costs: [4, 6, 8],
    desc: (lv) => `所有建筑升级费用 -${6 * lv}%（每级 -6%）。`,
  },
  {
    id: 'sleep', name: '沉睡协议', icon: '😴', maxLv: 2, costs: [4, 8],
    desc: (lv) => `离线补产效率 75% → ${Math.round((0.75 + 0.125 * lv) * 100)}%（每级 +12.5%）。`,
  },
  {
    id: 'luck', name: '幸运拾荒', icon: '🍀', maxLv: 3, costs: [4, 6, 8],
    desc: (lv) => `装备掉落品质提升：稀有掉率加成 +${25 * lv}%（每级 +25% 幸运系数）。`,
  },
  {
    id: 'veterans', name: '老兵血统', icon: '🎖️', maxLv: 3, costs: [4, 6, 8],
    desc: (lv) => `小队全员 ATK / HP +${15 * lv}%（每级 +15%）。`,
  },
  {
    id: 'haul', name: '满载而归', icon: '🎒', maxLv: 3, costs: [4, 6, 8],
    desc: (lv) => `小队战利品掉落数量 +${15 * lv}%（每级 +15%）。`,
  },
  {
    id: 'pioneer', name: '先驱视野', icon: '🛰️', maxLv: 1, costs: [6],
    desc: () => '每轮开局自带基础自动化：温室自动耕种、自动推进下一层、一键自动均衡人力。',
  },
  {
    id: 'memory', name: '文明残卷', icon: '📖', maxLv: 1, costs: [12],
    desc: () => '迁徙后保留最近研究的 3 项科技（不返还已花费资源）。',
  },
  {
    id: 'resonance', name: '辐尘共鸣', icon: '☢️', maxLv: 3, costs: [6, 8, 10],
    desc: (lv) => `全局营地与小队战力 +${8 * lv}%（每级 +8%）。`,
  },
];

export const TALENT_MAP = Object.fromEntries(TALENTS.map(t => [t.id, t]));

// v4.3 方舟核心强化：跨迁徙永久保留、无上限；每级费用 10 + Lv×5 辐尘；每级 +6%
export const ARK_CORE_META = {
  economy: { id: 'economy', name: '核心产能', icon: '⚙️', desc: (lv) => `全局营地与小队产出 +${6 * lv}%（每级 +6%）` },
  combat: { id: 'combat', name: '小队战备', icon: '🛡️', desc: (lv) => `小队全员 ATK / HP +${6 * lv}%（每级 +6%）` },
};
export const ARK_CORE_KEYS = ['economy', 'combat'];
export const ARK_CORE_STEP = 0.06;
export function arkCoreCost(lv) {
  const n = Math.max(0, Math.floor(Number(lv) || 0));
  return 10 + n * 5;
}
