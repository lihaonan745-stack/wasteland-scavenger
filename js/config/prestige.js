// 大迁徙（Prestige）与车队天赋树配置

// 周目递增的迁徙门槛（prestigeCount 为 0 基轮次：第 1 轮 0 / 第 2 轮 1 / 第 3 轮 2 / 第 4 轮起 3+）
// 第 1~3 轮：T3/T4/T5 + 12/15/17 科技 + 方舟 Lv1 + 本轮累计废料 30,000（不变）
// 第 4 轮起：T6 + 18 科技 + 方舟 Lv.2→5 + 本轮累计废料 60k→1M 逐轮递增（由 getPrestigeReq 计算）
export const PRESTIGE_SCRAP_REQ = 30000;
export const PRESTIGE_ROUND_REQS = [
  { zonesCleared: 3, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 12, arkLevel: 1 }, // 第 1 轮：通关 T3 静默中心医院
  { zonesCleared: 4, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 15, arkLevel: 1 }, // 第 2 轮：通关 T4 锈蚀工业区
  { zonesCleared: 5, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 17, arkLevel: 1 }, // 第 3 轮：通关 T5 辐射军事基地
  { zonesCleared: 6, scrapEarned: PRESTIGE_SCRAP_REQ, techsResearched: 18, arkLevel: 1 }, // 第 4 轮基础模板（方舟/废料门槛按周目动态递增）
];
export const PRESTIGE_MAX_ARK_REQ = 5;
export const PRESTIGE_SCRAP_GROWTH_BASE = 2;
export const PRESTIGE_SCRAP_CAP = 1000000;

// 兼容旧引用：PRESTIGE_REQ 指向第 1 轮门槛
export const PRESTIGE_REQ = PRESTIGE_ROUND_REQS[0];

// 按当前周目返回本轮大迁徙门槛（纯函数）
// prestigeCount=3（第 4 轮）：方舟 Lv.2、废料 60k；第 5 轮 Lv.3/120k；第 6 轮 Lv.4/240k；第 7 轮起方舟 Lv.5，废料 480k→960k→1M
export function getPrestigeReq(state) {
  const roundIdx = Math.max(0, Math.floor(Number(state && state.prestigeCount) || 0));
  if (roundIdx <= 2) return PRESTIGE_ROUND_REQS[roundIdx];
  return {
    zonesCleared: 6,
    scrapEarned: Math.min(PRESTIGE_SCRAP_CAP, Math.round(PRESTIGE_SCRAP_REQ * Math.pow(PRESTIGE_SCRAP_GROWTH_BASE, roundIdx - 2))),
    techsResearched: 18,
    arkLevel: Math.min(PRESTIGE_MAX_ARK_REQ, roundIdx - 1),
  };
}

// 首次突破 T4 / T5 / T6（一次性、跨存档永久只发一次）奖励辐尘
export const FRONTIER_BONUS = { 4: 6, 5: 10, 6: 16 };

// v4.3 辐尘全局平滑递减曲线（对数平滑 + 硬封顶 +300%，总倍率最高 ×4.0）：
// 前 50 尘每点 +2%（50 尘 bonus=1.0 → 总倍率 ×2.0）；超过 50 尘部分按 0.45 × log2(1 + (超出值)/50) 平滑递增；
// 总加成封顶 3.0（+300%，永不滚穿）。抑制 7 天高周目滚崩，同时保留前 3 轮强烈变强感。
export const DUST_EARLY_PER_POINT = 0.02;
export const DUST_EARLY_CAP = 50;
export const DUST_LATE_LOG_COEF = 0.45;
export const DUST_BONUS_CAP = 3.0;
export function dustBonusFromTotal(totalDust) {
  const d = Math.max(0, Number(totalDust) || 0);
  const early = Math.min(d, DUST_EARLY_CAP) * DUST_EARLY_PER_POINT;
  const over = d > DUST_EARLY_CAP ? DUST_LATE_LOG_COEF * Math.log2(1 + (d - DUST_EARLY_CAP) / DUST_EARLY_CAP) : 0;
  return Math.min(DUST_BONUS_CAP, early + over);
}
export const DUST_FORMULA_TEXT = '50 尘内大幅加成，之后平滑递增（最高 +300%）';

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

// v4.3 方舟核心强化：跨迁徙永久保留、无上限；每级 +4%；费用指数增长 round(15 × 1.45^Lv) 辐尘
export const ARK_CORE_META = {
  economy: { id: 'economy', name: '核心产能', icon: '⚙️', desc: (lv) => `全局营地与小队产出 +${4 * lv}%（每级 +4%）` },
  combat: { id: 'combat', name: '小队战备', icon: '🛡️', desc: (lv) => `小队全员 ATK / HP +${4 * lv}%（每级 +4%）` },
};
export const ARK_CORE_KEYS = ['economy', 'combat'];
export const ARK_CORE_STEP = 0.04;
export const ARK_CORE_BASE_COST = 15;
export const ARK_CORE_COST_GROWTH = 1.45;
export function arkCoreCost(lv) {
  const n = Math.max(0, Math.floor(Number(lv) || 0));
  return Math.round(ARK_CORE_BASE_COST * Math.pow(ARK_CORE_COST_GROWTH, n));
}
