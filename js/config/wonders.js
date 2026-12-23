// v3.3 大型长线奇观工程 + 营地「协议」配置（纯数据 + 纯函数，零 DOM）
// 3 座奇观各 5 阶，Phase 2/3/4 依次解锁；所有加成与费用均由公式动态计算

import { computePhase } from './buildings.js';

export const WONDERS = [
  {
    id: 'water_tower', name: '巨型净水循环塔', icon: 'water', phase: 2, maxLv: 5,
    mainTheme: 'water', // v4.3.1 展示层：奇观主题色（仅 UI，不参与数值）
    costBase: { scrap: 6000, parts: 450 }, costRate: 1.6,
    bonuses: { food: 0.25, water: 0.25, offlineEff: 0.02 },
    desc: '层层滤芯与冷凝管盘踞营地中央，把废土污水重新变成可饮用的生命线。',
  },
  {
    id: 'fusion_grid', name: '聚变能源矩阵', icon: 'bolt', phase: 3, maxLv: 5,
    mainTheme: 'power', // v4.3.1 展示层：奇观主题色（仅 UI，不参与数值）
    costBase: { parts: 1800, data: 900, scrap: 18000 }, costRate: 1.65,
    bonuses: { power: 0.30, scrap: 0.30, parts: 0.30, squadAtk: 0.12 },
    desc: '地下反应堆点亮整片废墟，也为小队武器提供源源不断的聚变电弧。',
  },
  {
    id: 'orbital_beacon', name: '轨道信标塔', icon: 'satellite', phase: 4, maxLv: 5,
    mainTheme: 'data', // v4.3.1 展示层：奇观主题色（仅 UI，不参与数值）
    costBase: { parts: 3600, data: 2400, chips: 500 }, costRate: 1.7,
    bonuses: { data: 0.25, drop: 0.25, dust: 0.15 },
    desc: '刺破辐射云层的天线阵列向轨道呼唤，让旧世界的卫星重新为营地指路。',
  },
];

export const WONDER_MAP = Object.fromEntries(WONDERS.map(w => [w.id, w]));
export const WONDER_IDS = WONDERS.map(w => w.id);

export const CAMP_MODES = {
  normal: {
    id: 'normal', name: '标准', prod: 1, consume: 1,
    desc: '产出 100% · 消耗 100%',
  },
  overdrive: {
    id: 'overdrive', name: '超频', prod: 1.35, consume: 1.25,
    desc: '全营地产出 +35% · 食物/净水/电力消耗 +25%',
  },
  eco: {
    id: 'eco', name: '节能', prod: 0.85, consume: 0.7,
    desc: '全营地产出 -15% · 食物/净水/电力消耗 -30%',
  },
};
export const CAMP_MODE_IDS = Object.keys(CAMP_MODES);

// 广播招募幸存者：消耗食物，费用随当前人口温和增长
// 10 人前保持原曲线 ceil(30 × 1.55^(pop-4))；10 人后每 +1 人固定 +120 食物（24 人约 2,097 食物）
export const RECRUIT_BASE_COST = 30;
export const RECRUIT_COST_RATE = 1.55;
export const RECRUIT_POST10_STEP = 120;
export function recruitCost(survivors) {
  const pop = Number.isFinite(Number(survivors)) ? Math.max(4, Math.floor(Number(survivors))) : 4;
  if (pop <= 10) return Math.ceil(RECRUIT_BASE_COST * Math.pow(RECRUIT_COST_RATE, pop - 4));
  const atTen = Math.ceil(RECRUIT_BASE_COST * Math.pow(RECRUIT_COST_RATE, 6));
  return atTen + (pop - 10) * RECRUIT_POST10_STEP;
}

export function getWonderLevel(state, id) {
  const def = WONDER_MAP[id];
  const max = def ? def.maxLv : 5;
  const raw = state && state.wonders ? state.wonders[id] : 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(max, Math.floor(n));
}

// 第 lv 阶（从 0 开始）升到 lv+1 阶的指数费用
export function wonderCost(def, lv) {
  const out = {};
  if (!def) return out;
  const step = Math.max(0, Math.floor(Number(lv) || 0));
  for (const k of Object.keys(def.costBase)) {
    out[k] = Math.ceil(def.costBase[k] * Math.pow(def.costRate, step));
  }
  return out;
}

// 奇观子标签解锁条件：进入 Phase 2 / 历史辐尘 > 0 / 已建过奇观或已解锁过
export function isWonderTabUnlocked(state) {
  if (!state) return false;
  if (state.meta && (state.meta.wondersUnlocked || (state.meta.dustEarned || 0) > 0)) return true;
  if ((state.prestigeCount || 0) >= 1) return true;
  if (state.resources && (state.resources.dust || 0) > 0.01) return true;
  if (state.wonders && WONDER_IDS.some(id => (state.wonders[id] || 0) > 0)) return true;
  const best = state.meta && state.meta.wondersBest;
  if (best && WONDER_IDS.some(id => (best[id] || 0) > 0)) return true;
  try {
    if (computePhase(state.buildings || {}) >= 2) return true;
  } catch (e) { /* ignore */ }
  return false;
}

function pct(v) {
  const n = Math.round(v * 10000) / 100;
  return `${n}%`;
}

// 按当前阶数动态生成「已生效加成 / 下一阶加成」文案
export function describeWonder(id, lv) {
  const current = Math.max(0, Math.floor(Number(lv) || 0));
  if (id === 'water_tower') {
    const b = WONDER_MAP.water_tower.bonuses;
    const cur = `食物/净水产出 +${pct(b.food * current)} · 离线效率 +${pct(b.offlineEff * current)}`;
    const nextLv = current + 1;
    const next = `下一阶：食物/净水产出 +${pct(b.food * nextLv)} · 离线效率 +${pct(b.offlineEff * nextLv)}`;
    return { current: current > 0 ? `当前：${cur}` : '当前：尚未建成（无加成）', next };
  }
  if (id === 'fusion_grid') {
    const b = WONDER_MAP.fusion_grid.bonuses;
    const cur = `电力/废料/零件产出 +${pct(b.power * current)} · 小队攻击 +${pct(b.squadAtk * current)}`;
    const nextLv = current + 1;
    const next = `下一阶：电力/废料/零件产出 +${pct(b.power * nextLv)} · 小队攻击 +${pct(b.squadAtk * nextLv)}`;
    return { current: current > 0 ? `当前：${cur}` : '当前：尚未建成（无加成）', next };
  }
  if (id === 'orbital_beacon') {
    const b = WONDER_MAP.orbital_beacon.bonuses;
    const cur = `科研数据产出 +${pct(b.data * current)} · 装备掉率 +${pct(b.drop * current)} · 迁徙辐尘 +${pct(b.dust * current)}`;
    const nextLv = current + 1;
    const next = `下一阶：科研数据产出 +${pct(b.data * nextLv)} · 装备掉率 +${pct(b.drop * nextLv)} · 迁徙辐尘 +${pct(b.dust * nextLv)}`;
    return { current: current > 0 ? `当前：${cur}` : '当前：尚未建成（无加成）', next };
  }
  return { current: '', next: '' };
}
