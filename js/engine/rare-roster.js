// v6.1 稀有幸存者图鉴：独立确定性 RNG、12 抽保底、永久发现与光环汇总。
// 不读取 / 写入 state.rngState，不调用装备生成器，旧存档默认全 1 倍率。

import {
  RARE_SURVIVORS, RARE_SURVIVOR_MAP, RARE_SURVIVOR_IDS, createRareRosterState,
  RARE_DROP_RATE, RARE_PITY_LIMIT,
} from '../config/rare-survivors.js';

function int(v, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : fallback;
}

export function normalizeRareRoster(raw) {
  const out = createRareRosterState();
  if (!raw || typeof raw !== 'object') return out;
  const seen = new Set(Array.isArray(raw.discovered) ? raw.discovered : []);
  out.discovered = RARE_SURVIVOR_IDS.filter(id => seen.has(id));
  out.pity = int(raw.pity, 0, RARE_PITY_LIMIT);
  const last = raw.lastUnlocked;
  if (last && RARE_SURVIVOR_MAP[last.id] && Number.isFinite(Number(last.at))) {
    out.lastUnlocked = { id: last.id, at: int(last.at) };
  }
  return out;
}

export function ensureRareRoster(state) {
  if (!state.rareRoster || typeof state.rareRoster !== 'object') state.rareRoster = createRareRosterState();
  return state.rareRoster;
}

// 由核心 RNG 当前值 + pity 派生独立 mulberry32；只观察核心 RNG，绝不推进它。
export function rareRandom(state) {
  const roster = ensureRareRoster(state);
  let t = ((Number(state.rngState) || 1) ^ Math.imul(roster.pity + 1, 0x9e3779b9) ^ 0xA511E9B3) >>> 0;
  t = (t + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function getRareBonuses(state) {
  const bonuses = { squadAtk: 0, scrap: 0, food: 0, water: 0, data: 0, defense: 0 };
  const discovered = new Set(Array.isArray(state?.rareRoster?.discovered) ? state.rareRoster.discovered : []);
  for (const def of RARE_SURVIVORS) {
    if (!discovered.has(def.id)) continue;
    for (const [key, value] of Object.entries(def.bonus)) bonuses[key] += value;
  }
  // 每项独立封顶 10%，重复 id 通过 Set 去重，绝不产生隐形叠加。
  for (const key of Object.keys(bonuses)) bonuses[key] = Math.min(0.10, Math.max(0, bonuses[key]));
  return {
    ...bonuses,
    squadAtkMult: 1 + bonuses.squadAtk,
    scrapMult: 1 + bonuses.scrap,
    foodMult: 1 + bonuses.food,
    waterMult: 1 + bonuses.water,
    dataMult: 1 + bonuses.data,
    defenseMult: 1 + bonuses.defense,
    damageTakenMult: 1 / (1 + bonuses.defense),
    healMult: 1 + bonuses.defense,
  };
}

export function getRareRosterView(state) {
  const roster = ensureRareRoster(state);
  return {
    discovered: [...roster.discovered],
    pity: roster.pity,
    pityMax: RARE_PITY_LIMIT,
    pityRemaining: RARE_SURVIVOR_IDS.length - roster.discovered.length ? RARE_PITY_LIMIT + 1 - roster.pity : 0,
    complete: roster.discovered.length >= RARE_SURVIVOR_IDS.length,
    lastUnlocked: roster.lastUnlocked ? { ...roster.lastUnlocked } : null,
    entries: RARE_SURVIVORS.map(def => ({ ...def, unlocked: roster.discovered.includes(def.id) })),
  };
}

function discover(state, id) {
  const roster = ensureRareRoster(state);
  if (!RARE_SURVIVOR_MAP[id] || roster.discovered.includes(id)) return null;
  roster.discovered.push(id);
  roster.pity = 0;
  roster.lastUnlocked = { id, at: int(state?.runStats?.playSec) };
  return { id, def: RARE_SURVIVOR_MAP[id], at: roster.lastUnlocked.at };
}

export function rollRareRecruit(state) {
  const roster = ensureRareRoster(state);
  const pool = RARE_SURVIVOR_IDS.filter(id => !roster.discovered.includes(id));
  if (!pool.length) return { ok: false, reason: '稀有图鉴已集齐', complete: true };
  const roll = rareRandom(state);
  if (roster.pity < RARE_PITY_LIMIT && roll >= RARE_DROP_RATE) {
    roster.pity += 1;
    return { ok: false, pity: roster.pity, roll };
  }
  const picked = pool[Math.min(pool.length - 1, Math.floor(rareRandom(state) * pool.length))];
  const unlocked = discover(state, picked);
  return { ok: true, ...unlocked, roll, pity: 0 };
}

// QA 确定性钩子：与正常发现使用同一写入路径，因此不重复、不叠加。
export function unlockRareSurvivorForTest(state, id) {
  if (!RARE_SURVIVOR_MAP[id]) return { ok: false, reason: '未知稀有幸存者' };
  const unlocked = discover(state, id);
  return unlocked ? { ok: true, ...unlocked } : { ok: false, reason: '已发现' };
}

export { RARE_SURVIVORS, RARE_SURVIVOR_MAP };
