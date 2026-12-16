// 大迁徙（Prestige）与车队天赋树配置

export const PRESTIGE_REQ = {
  zonesCleared: 3, // 击败静默中心医院（T3）BOSS
  scrapEarned: 30000, // 本轮累计获得废料
  techsResearched: 12, // 本轮已研究科技数
  arkLevel: 1, // 方舟奇观工程 Lv1（Phase 4 末日方舟建成）
};

export const DUST_BASE = 3;
export const DUST_PER_ZONE = 1.5;
export const DUST_PER_ARK = 1.5;
export const DUST_TECH_DIVISOR = 4; // 每 4 项已研究科技 +1 辐尘
export const DUST_MAX_TECH_BONUS = 6;
export const DUST_ARK_MULT = 0.15;
export const DUST_GLOBAL_BONUS = 0.03; // 每点历史辐尘：全局营地/小队 +3%

export const DUST_FORMULA_TEXT = '辐尘 = floor((3 + 1.5×已通关区域数 + 1.5×方舟等级 + min(6, floor(已研究科技/4))) × (1 + 15%×方舟等级))';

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
