// 游戏主循环与高阶操作：tick、科技研究、成就、大迁徙、车队天赋
// 纯逻辑零 DOM

import { ACHIEVEMENTS, ACHIEVEMENT_MAP } from '../config/achievements.js';
import { TECHS, TECH_MAP, TECH_BRANCHES } from '../config/tech.js';
import {
  PRESTIGE_REQ, PRESTIGE_ROUND_REQS, getPrestigeReq, TALENTS, TALENT_MAP,
  DUST_BASE, DUST_PER_ZONE, DUST_PER_ARK, DUST_TECH_DIVISOR, DUST_MAX_TECH_BONUS, DUST_ARK_MULT,
  ARK_CORE_META, ARK_CORE_KEYS, arkCoreCost,
} from '../config/prestige.js';
import { ZONES } from '../config/zones.js';
import { CLASSES } from '../config/gear.js';
import {
  pushLog, createRunState, applyStarterLoadout, nextRandom,
} from './state.js';
import {
  getMods, getPhase, getRates, canAfford, payCost, addResource, tickEconomy,
  sumTechEffect, getTalent, hasTech, hasAuto, getWonderBonuses,
} from './economy.js';
import {
  ensureHp, syncSquad, stepCombat, grantKillLoot, tapZombie, claimAirdrop,
  tickAirdrop, spawnAirdrop, getAirdropView,
  setFocusEnemyIndex, getFocusEnemyIndex, getFocusTargetIndex, getCampDefenses,
} from './combat.js';
import { tickEvents, flushAutoEvents } from './events.js';
import { tickCompanions } from './companions.js';
import { tickEncounters } from './encounters.js';

export function tickBuffs(state, dt) {
  if (!state.buffs || state.buffs.length === 0) return;
  for (const b of state.buffs) b.sec -= dt;
  state.buffs = state.buffs.filter(b => b.sec > 0);
}

// 成就检查（永久项，大迁徙后保留）
export function checkAchievements(state) {
  const b = state.buildings;
  let levels = 0;
  for (const k of Object.keys(b)) levels += b[k] || 0;
  state.stats.buildingLevels = levels;
  state.stats.maxPhase = Math.max(state.stats.maxPhase || 1, getPhase(state));
  state.stats.maxTechsInRun = Math.max(state.stats.maxTechsInRun || 0, state.runStats.techsResearched || 0);
  state.stats.maxZoneThisRun = Math.max(state.stats.maxZoneThisRun || 0, state.progress.zonesCleared || 0);
  if (!state.meta.achievements) state.meta.achievements = {};
  const newly = [];
  for (const a of ACHIEVEMENTS) {
    if (state.meta.achievements[a.id]) continue;
    let ok = false;
    try { ok = !!a.check(state); } catch (e) { ok = false; }
    if (ok) {
      state.meta.achievements[a.id] = true;
      newly.push(a);
      pushLog(state, `🏅 成就达成：${a.name}（${a.desc}）永久产出 +1%`, 'good');
    }
  }
  return newly;
}

// 主循环单步
export function tick(state, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  syncSquad(state);
  tickBuffs(state, dt);
  tickCompanions(state, dt, getRates(state).prod.scrap || 0);
  tickEconomy(state, dt);
  tickEvents(state, dt);
  stepCombat(state, dt);
  tickEncounters(state, dt);
  checkAchievements(state);
  state.runStats.playSec += dt;
  state.stats.totalPlaySec += dt;
}

// 连续推进（离线 / 无头模拟用），按整数秒步进，余数单独结算
export function advanceState(state, seconds, opts = {}) {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return 0;
  const step = opts.dt || 1;
  let remaining = seconds;
  let total = 0;
  let guard = 0;
  while (remaining > 1e-9 && guard++ < 2_000_000) {
    const d = Math.min(step, remaining);
    tick(state, d);
    remaining -= d;
    total += d;
  }
  return total;
}

// ===== 科技 =====
export function techRequirementMet(state, id) {
  const def = TECH_MAP[id];
  if (!def) return false;
  if (hasTech(state, id)) return false;
  for (const r of def.req || []) if (!hasTech(state, r)) return false;
  return true;
}

export function researchTech(state, id) {
  const def = TECH_MAP[id];
  if (!def) return { ok: false, reason: '未知科技' };
  if (hasTech(state, id)) return { ok: false, reason: '已研究' };
  if (!techRequirementMet(state, id)) return { ok: false, reason: '前置科技未满足' };
  if (!canAfford(state, def.cost)) return { ok: false, reason: '资源不足' };
  payCost(state, def.cost);
  state.techs.push(id);
  state.runStats.techsResearched += 1;
  state.stats.maxTechsInRun = Math.max(state.stats.maxTechsInRun || 0, state.runStats.techsResearched);
  pushLog(state, `🔬 研究完成：${def.name} — ${def.desc}`, 'good');
  if (id === 'squad_expand_2' || id === 'squad_expand_4') syncSquad(state);
  if (id === 'radio_ai') flushAutoEvents(state);
  return { ok: true, id, tech: def };
}

// 返回某分支的科技状态列表（供 UI）
export function getTechTreeState(state) {
  const out = {};
  for (const br of TECH_BRANCHES) out[br.id] = TECHS.filter(t => t.branch === br.id).map(t => {
    const researched = hasTech(state, t.id);
    const reqMet = researched ? true : techRequirementMet(state, t.id);
    const affordable = researched ? false : canAfford(state, t.cost);
    return { def: t, researched, reqMet, affordable, canResearch: !researched && reqMet && affordable };
  });
  return out;
}

// ===== 无线电自动协议 =====
export function setRadioProtocol(state, protocol) {
  if (!['safe', 'balanced', 'bold'].includes(protocol)) return { ok: false };
  state.settings.radioProtocol = protocol;
  const n = flushAutoEvents(state);
  return { ok: true, autoResolved: n };
}

// ===== 大迁徙（Prestige） =====
export function checkPrestige(state) {
  const req = getPrestigeReq(state);
  const round = Math.max(0, Math.floor(Number(state.prestigeCount) || 0)) + 1;
  const targetIdx = Math.max(0, Math.min(ZONES.length - 1, req.zonesCleared - 1));
  const targetZone = ZONES[targetIdx];
  const ark = state.buildings.ark || 0;
  const items = [
    {
      key: 'zones', label: `通关「${targetZone.name}」（第 ${req.zonesCleared} 区 BOSS）`,
      have: state.progress.zonesCleared, need: req.zonesCleared,
      ok: state.progress.zonesCleared >= req.zonesCleared,
    },
    {
      key: 'ark', label: '建成方舟奇观工程（Phase 4 末日方舟）',
      have: ark, need: req.arkLevel,
      ok: ark >= req.arkLevel,
    },
    {
      // v4.3 修复：按「已掌握科技总数（含跨轮永久 + 文明残卷保留）」统计，避免第 4+ 轮最多新研究 17 项导致死锁
      key: 'techs', label: '已掌握科技（含跨轮保留）',
      have: state.techs.length, need: req.techsResearched,
      ok: state.techs.length >= req.techsResearched,
    },
    {
      key: 'scrap', label: '本轮累计获得废料',
      have: Math.floor(state.runStats.scrapEarned), need: req.scrapEarned,
      ok: state.runStats.scrapEarned >= req.scrapEarned,
    },
  ];
  return {
    eligible: items.every(i => i.ok), items, req, round,
    targetZone: { index: targetIdx, tier: targetZone.tier, name: targetZone.name },
    targetLabel: `T${req.zonesCleared} ${targetZone.name}`,
  };
}

// 大迁徙可得辐尘：floor((3 + 1.5×已通关区域 + 1.5×方舟等级 + min(6, floor(科技/4))) × (1 + 0.15×方舟等级))
export function calcDustGain(state) {
  if (state.progress.zonesCleared < 1) return 0;
  const ark = state.buildings.ark || 0;
  const techBonus = Math.min(DUST_MAX_TECH_BONUS, Math.floor((state.runStats.techsResearched || 0) / DUST_TECH_DIVISOR));
  const base = DUST_BASE + DUST_PER_ZONE * state.progress.zonesCleared + DUST_PER_ARK * ark + techBonus;
  const mult = (1 + DUST_ARK_MULT * ark) * getWonderBonuses(state).dustMult;
  return Math.max(1, Math.floor(base * mult));
}

export function prestige(state, now = Date.now()) {
  const chk = checkPrestige(state);
  if (!chk.eligible) return { ok: false, reason: '尚未达成大迁徙里程碑', check: chk };
  const dust = calcDustGain(state);
  const keepTechs = getTalent(state, 'memory') > 0 ? state.techs.slice(-3) : [];
  const next = createRunState(state, now);
  next.resources.dust = (state.resources.dust || 0) + dust;
  next.meta.dustEarned = (state.meta.dustEarned || 0) + dust;
  next.stats.prestiges = (state.stats.prestiges || 0) + 1;
  next.meta.bestZoneCleared = Math.max(next.meta.bestZoneCleared || 0, state.progress.zonesCleared);
  next.keptTechs = keepTechs;
  applyStarterLoadout(next);
  syncSquad(next);
  ensureHp(next, true);
  pushLog(next, `☄️ 第 ${next.prestigeCount} 次大迁徙完成：获得 ${dust} 枚辐尘核心（历史累计 ${next.meta.dustEarned}）`, 'gold');
  const permTechs = next.techs.filter(id => TECH_MAP[id]?.permanentAcrossRuns);
  if (permTechs.length) pushLog(next, `✦ 跨轮永久科技保留：${permTechs.map(id => TECH_MAP[id]?.name || id).join('、')}`, 'gold');
  if (keepTechs.length) pushLog(next, `📖 文明残卷生效：保留科技 ${keepTechs.map(id => TECH_MAP[id]?.name || id).join('、')}`, 'good');
  if ((next.meta.talents.ember || 0) > 0) pushLog(next, `🔥 余烬火种生效：开局赠送温室菜棚 / 深井水站 / 废料拆解场 Lv${next.meta.talents.ember}`, 'good');
  return { ok: true, state: next, dust };
}

// ===== 车队天赋 =====
export function buyTalent(state, id) {
  const def = TALENT_MAP[id];
  if (!def) return { ok: false, reason: '未知天赋' };
  const lv = getTalent(state, id);
  if (lv >= def.maxLv) return { ok: false, reason: '已满级' };
  const cost = def.costs[lv];
  if ((state.resources.dust || 0) + 1e-9 < cost) return { ok: false, reason: `辐尘不足（需要 ${cost}）` };
  state.resources.dust -= cost;
  state.meta.talents[id] = lv + 1;
  pushLog(state, `☢️ 车队天赋提升：${def.name} Lv${lv + 1}`, 'gold');
  return { ok: true, id, lv: lv + 1, cost };
}

export function getTalentStateList(state) {
  return TALENTS.map(def => {
    const lv = getTalent(state, def.id);
    const maxed = lv >= def.maxLv;
    const cost = maxed ? null : def.costs[lv];
    return {
      def, lv, maxed, cost,
      affordable: !maxed && (state.resources.dust || 0) + 1e-9 >= cost,
      desc: def.desc(lv),
      nextDesc: maxed ? null : def.desc(lv + 1),
    };
  });
}

// ===== v4.3 方舟核心强化（跨迁徙永久、无上限；费用 round(15×1.45^Lv) 辐尘，每级 +4%）=====
export function getArkCoreStateList(state) {
  const core = state.arkCore && typeof state.arkCore === 'object' ? state.arkCore : {};
  return ARK_CORE_KEYS.map(key => {
    const def = ARK_CORE_META[key];
    const lv = Math.max(0, Math.floor(Number(core[key]) || 0));
    const cost = arkCoreCost(lv);
    return {
      key, def, lv, cost,
      affordable: (state.resources.dust || 0) + 1e-9 >= cost,
      desc: def.desc(lv),
      nextDesc: def.desc(lv + 1),
    };
  });
}

export function buyArkCore(state, key) {
  if (!ARK_CORE_KEYS.includes(key)) return { ok: false, reason: '未知方舟核心强化' };
  if (!state.arkCore || typeof state.arkCore !== 'object') state.arkCore = { economy: 0, combat: 0 };
  const lv = Math.max(0, Math.floor(Number(state.arkCore[key]) || 0));
  if (lv >= 1e6) return { ok: false, reason: '已达强化上限' };
  const cost = arkCoreCost(lv);
  if ((state.resources.dust || 0) + 1e-9 < cost) return { ok: false, reason: `辐尘不足（需要 ${cost}）` };
  state.resources.dust = Math.max(0, state.resources.dust - cost);
  state.arkCore[key] = lv + 1;
  const def = ARK_CORE_META[key];
  pushLog(state, `☄️ 方舟核心强化：${def.name} Lv.${lv + 1}（${def.desc(lv + 1)}）`, 'gold');
  return { ok: true, key, lv: lv + 1, cost, name: def.name };
}

export {
  getMods, getPhase, getRates, addResource,
} from './economy.js';
export { CLASSES } from '../config/gear.js';
export { nextRandom } from './state.js';
export {
  grantKillLoot, tapZombie, claimAirdrop, tickAirdrop, spawnAirdrop, getAirdropView,
  setFocusEnemyIndex, getFocusEnemyIndex, getFocusTargetIndex, getCampDefenses,
} from './combat.js';
export {
  getUnlockedCompanions, petCompanion, getCompanionBuffMult, getPatrolDroneDpsMult,
} from './companions.js';
export { getRareBonuses, getRareRosterView, rollRareRecruit, unlockRareSurvivorForTest } from './rare-roster.js';
export { spawnEncounterForTest, buyCaravanOffer, salvageWreck, getEncounterView, tickEncounters } from './encounters.js';
