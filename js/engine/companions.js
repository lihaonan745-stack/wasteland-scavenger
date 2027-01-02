// v6.1 伴侣运行时：游戏内秒时钟、非叠加鼓舞、履带机定时回收。
// 本模块不 import economy，避免 economy → companions → economy 循环；
// 履带机回收由 game.tick 传入 getRates(state).prod.scrap 的实时值。

import { computePhase } from '../config/buildings.js';
import {
  COMPANIONS, COMPANION_MAP, COMPANION_IDS, createCompanionState,
  COMPANION_BUFF_SECONDS, COMPANION_COOLDOWN_SECONDS, COMPANION_BUFF_MULT,
  CRAWLER_LOOT_INTERVAL, CRAWLER_LOOT_MIN, CRAWLER_LOOT_MAX, DRONE_HORDE_DPS_MULT,
} from '../config/companions.js';

function finiteNonNegative(v, fallback = 0, max = 1e300) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : fallback;
}

export function normalizeCompanions(raw) {
  const out = createCompanionState();
  if (!raw || typeof raw !== 'object') return out;
  out.buffUntil = finiteNonNegative(raw.buffUntil);
  out.totalPets = Math.floor(finiteNonNegative(raw.totalPets));
  out.crawlerTimer = finiteNonNegative(raw.crawlerTimer, 0, CRAWLER_LOOT_INTERVAL);
  const cds = raw.cooldowns && typeof raw.cooldowns === 'object' ? raw.cooldowns : {};
  for (const id of COMPANION_IDS) out.cooldowns[id] = finiteNonNegative(cds[id], 0, COMPANION_COOLDOWN_SECONDS);
  const loot = raw.lastCrawlerLoot;
  if (loot && typeof loot === 'object' && Number.isFinite(Number(loot.amount)) && Number(loot.amount) >= 0) {
    out.lastCrawlerLoot = { amount: finiteNonNegative(loot.amount), at: finiteNonNegative(loot.at) };
  }
  return out;
}

export function ensureCompanions(state) {
  if (!state.companions || typeof state.companions !== 'object') state.companions = createCompanionState();
  return state.companions;
}

export function getGameSeconds(state) {
  return finiteNonNegative(state?.runStats?.playSec);
}

export function isCompanionUnlocked(state, id) {
  const def = COMPANION_MAP[id];
  return !!def && computePhase(state?.buildings || {}) >= def.phase;
}

export function getCompanionBuffMult(state) {
  const c = state?.companions;
  return c && finiteNonNegative(c.buffUntil) > getGameSeconds(state) ? COMPANION_BUFF_MULT : 1;
}

export function getCompanionBuffSeconds(state) {
  const c = state?.companions;
  return c ? Math.max(0, finiteNonNegative(c.buffUntil) - getGameSeconds(state)) : 0;
}

export function getPatrolDroneDpsMult(state) {
  return isCompanionUnlocked(state, 'patrol_drone') ? DRONE_HORDE_DPS_MULT : 1;
}

export function getUnlockedCompanions(state) {
  const c = ensureCompanions(state);
  const phase = computePhase(state?.buildings || {});
  return {
    phase,
    buffSec: getCompanionBuffSeconds(state),
    buffMult: getCompanionBuffMult(state),
    companions: COMPANIONS.filter(def => phase >= def.phase).map(def => ({
      ...def,
      unlocked: true,
      cooldownSec: finiteNonNegative(c.cooldowns?.[def.id]),
      canPet: finiteNonNegative(c.cooldowns?.[def.id]) <= 1e-9,
    })),
  };
}

export function petCompanion(state, id) {
  const def = COMPANION_MAP[id];
  if (!def) return { ok: false, reason: '未知伴侣' };
  if (!isCompanionUnlocked(state, id)) return { ok: false, reason: `营地时代 ${def.phase} 解锁` };
  const c = ensureCompanions(state);
  const cd = finiteNonNegative(c.cooldowns?.[id]);
  if (cd > 1e-9) return { ok: false, reason: `冷却中（剩余 ${Math.ceil(cd)} 秒）`, cooldownSec: cd };
  c.cooldowns[id] = COMPANION_COOLDOWN_SECONDS;
  c.buffUntil = getGameSeconds(state) + COMPANION_BUFF_SECONDS; // 刷新，绝不叠加
  c.totalPets = Math.floor(finiteNonNegative(c.totalPets)) + 1;
  return { ok: true, id, buffSec: COMPANION_BUFF_SECONDS, cooldownSec: COMPANION_COOLDOWN_SECONDS };
}

// 共享 tick（在线 / 离线）调用。scrapPerSec 必须来自调用方的实时 getRates。
export function tickCompanions(state, dt, scrapPerSec = 0) {
  if (!state || !(dt > 0) || !Number.isFinite(dt)) return { loot: null };
  const c = ensureCompanions(state);
  for (const id of COMPANION_IDS) {
    c.cooldowns[id] = Math.max(0, finiteNonNegative(c.cooldowns?.[id]) - dt);
  }
  if (!isCompanionUnlocked(state, 'scrap_crawler')) return { loot: null };
  c.crawlerTimer = finiteNonNegative(c.crawlerTimer) + dt;
  if (c.crawlerTimer + 1e-9 < CRAWLER_LOOT_INTERVAL) return { loot: null };
  c.crawlerTimer = Math.max(0, c.crawlerTimer - CRAWLER_LOOT_INTERVAL);
  const rate = Number(scrapPerSec);
  const amount = Math.min(CRAWLER_LOOT_MAX, Math.max(CRAWLER_LOOT_MIN,
    Math.floor((Number.isFinite(rate) ? rate : 0) * 20)));
  state.resources.scrap += amount;
  state.runStats.scrapEarned += amount;
  state.stats.lifetimeScrap += amount;
  c.lastCrawlerLoot = { amount, at: getGameSeconds(state) };
  return { loot: { amount, at: getGameSeconds(state) } };
}

export function resetCompanionsForRun(state) {
  const totalPets = Math.floor(finiteNonNegative(state?.companions?.totalPets));
  state.companions = createCompanionState();
  state.companions.totalPets = totalPets;
  return state.companions;
}

export { COMPANIONS, COMPANION_MAP };
